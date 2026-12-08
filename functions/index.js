/* বিকাশ পেমেন্ট গেটওয়ে (Tokenized Checkout) — Firebase Cloud Functions
   গোপন তথ্য (app key, secret, username, password) সার্ভারে থাকে, ব্রাউজারে যায় না।
   প্রবাহ: অ্যাপ → bkashCreate → বিকাশের পেমেন্ট পাতা → bkashCallback → যাচাই → প্রিমিয়াম চালু → অ্যাপে ফেরত */
const { onRequest } = require('firebase-functions/v2/https');
const { defineSecret } = require('firebase-functions/params');
const admin = require('firebase-admin');
admin.initializeApp();
const db = admin.firestore();

const APP_KEY = defineSecret('BKASH_APP_KEY');
const APP_SECRET = defineSecret('BKASH_APP_SECRET');
const USERNAME = defineSecret('BKASH_USERNAME');
const PASSWORD = defineSecret('BKASH_PASSWORD');
const AI_KEY = defineSecret('ANTHROPIC_API_KEY');
const SECRETS = [APP_KEY, APP_SECRET, USERNAME, PASSWORD];

const LIVE = String(process.env.BKASH_MODE || 'sandbox') === 'live';
const BASE = LIVE ? 'https://tokenized.pay.bka.sh/v1.2.0-beta' : 'https://tokenized.sandbox.bka.sh/v1.2.0-beta';
const APP_URL = String(process.env.APP_URL || '').replace(/\/+$/, ''); // যেমন https://barbjsmcq.com
const REGION = 'asia-south1';
const PROJECT = process.env.GCLOUD_PROJECT || (() => { try { return JSON.parse(process.env.FIREBASE_CONFIG).projectId; } catch (e) { return ''; } })();
const OPTS = { secrets: SECRETS, region: REGION, timeoutSeconds: 60, maxInstances: 10, memory: '256MiB' };

// ---------- বিকাশ API ----------
let TOKEN = null, TOKEN_AT = 0;
async function call(path, body, headers) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 30000);
  try {
    const r = await fetch(BASE + path, { method: 'POST', signal: ctl.signal, headers: { 'content-type': 'application/json', accept: 'application/json', ...headers }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    return j;
  } finally { clearTimeout(t); }
}
async function token() {
  if (TOKEN && Date.now() - TOKEN_AT < 50 * 60 * 1000) return TOKEN; // টোকেন ১ ঘণ্টা বৈধ
  const j = await call('/tokenized/checkout/token/grant', { app_key: APP_KEY.value(), app_secret: APP_SECRET.value() },
    { username: USERNAME.value(), password: PASSWORD.value() });
  if (!j.id_token) throw new Error('token grant failed: ' + (j.statusMessage || j.errorMessage || JSON.stringify(j)));
  TOKEN = j.id_token; TOKEN_AT = Date.now(); return TOKEN;
}
const auth = async () => ({ authorization: await token(), 'x-app-key': APP_KEY.value() });

// দাম সার্ভারেই ঠিক হয় (এডমিনের config/pay থেকে) — ব্রাউজারের পাঠানো দাম বিশ্বাস করা হয় না
async function price() {
  const s = await db.doc('config/pay').get(); const c = s.exists ? s.data() : {};
  if (c.on === false) return 0;
  const p = Math.round((Number(c.price) || 500) * (100 - (Number(c.disc) || 0)) / 100);
  return Math.max(1, p);
}
function cors(req, res) {
  res.set('Access-Control-Allow-Origin', APP_URL || '*');
  res.set('Access-Control-Allow-Headers', 'authorization, content-type');
  res.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
  if (req.method === 'OPTIONS') { res.status(204).send(''); return true; }
  return false;
}
const back = (res, st, extra = '') => res.redirect(302, (APP_URL || '') + '/#/premium/' + st + extra);

// ---------- ১. পেমেন্ট শুরু ----------
exports.bkashCreate = onRequest(OPTS, async (req, res) => {
  if (cors(req, res)) return;
  if (req.method !== 'POST') return res.status(405).json({ code: 'method' });
  let user;
  try { user = await admin.auth().verifyIdToken(String(req.get('Authorization') || '').replace(/^Bearer\s+/i, '')); }
  catch (e) { return res.status(401).json({ code: 'login' }); }
  const uid = user.uid;
  try {
    const g = await db.doc('grants/' + uid).get();
    if (g.exists && g.data().paid) return res.status(409).json({ code: 'already' });
    const amount = await price();
    if (!amount) return res.status(400).json({ code: 'free' });
    const inv = 'MCQ' + Date.now().toString(36).toUpperCase() + uid.slice(0, 4).toUpperCase();
    const callbackURL = process.env.CALLBACK_URL || `https://${REGION}-${PROJECT}.cloudfunctions.net/bkashCallback`;
    const j = await call('/tokenized/checkout/create', {
      mode: '0011', payerReference: uid.slice(0, 20), callbackURL, amount: amount.toFixed(2), currency: 'BDT', intent: 'sale', merchantInvoiceNumber: inv
    }, await auth());
    if (!j.paymentID || !j.bkashURL) { console.error('create', j); return res.status(502).json({ code: 'bkash', message: j.statusMessage || j.errorMessage || '' }); }
    await db.doc('payments/' + j.paymentID).set({ uid, amount, inv, name: user.name || user.email || user.phone_number || '', status: 'created', at: Date.now() });
    res.json({ url: j.bkashURL });
  } catch (e) { console.error(e); res.status(500).json({ code: 'server' }); }
});

// ---------- ২. বিকাশ থেকে ফেরত, যাচাই ও প্রিমিয়াম চালু ----------
exports.bkashCallback = onRequest(OPTS, async (req, res) => {
  const paymentID = String(req.query.paymentID || ''), status = String(req.query.status || '');
  if (!/^[\w-]{3,100}$/.test(paymentID)) return back(res, 'fail');
  const ref = db.doc('payments/' + paymentID);
  const snap = await ref.get();
  if (!snap.exists) return back(res, 'fail');
  const p = snap.data();
  if (p.status === 'done') return back(res, 'ok');
  if (status !== 'success') { await ref.set({ status, done: Date.now() }, { merge: true }); return back(res, status === 'cancel' ? 'cancel' : 'fail'); }
  try {
    let r = await call('/tokenized/checkout/execute', { paymentID }, await auth());
    // execute কোনো কারণে সাড়া না দিলে বিকাশে অবস্থা জেনে নেওয়া
    if (!r || !r.transactionStatus) r = await call('/tokenized/checkout/payment/status', { paymentID }, await auth());
    const ok = r && r.transactionStatus === 'Completed' && Math.abs(Number(r.amount) - Number(p.amount)) < 0.01;
    if (!ok) { console.error('execute', r); await ref.set({ status: 'failed', bk: r || null, done: Date.now() }, { merge: true }); return back(res, 'fail'); }
    const trx = String(r.trxID || '');
    const batch = db.batch();
    batch.set(db.doc('grants/' + p.uid), { paid: true, at: Date.now(), trx, amount: p.amount, via: 'bkash' });
    batch.set(db.doc('orders/' + p.uid), { uid: p.uid, name: p.name || '', phone: String(r.customerMsisdn || ''), trx, method: 'bkash', amount: p.amount, status: 'approved', auto: true, at: p.at, done: Date.now() });
    batch.set(ref, { status: 'done', trx, done: Date.now() }, { merge: true });
    await batch.commit();
    back(res, 'ok', '/' + encodeURIComponent(trx));
  } catch (e) { console.error(e); back(res, 'fail'); }
});


/* ================= AI আইন সহায়ক =================
   API key সার্ভারে থাকে, শিক্ষার্থীর ব্রাউজারে কখনো যায় না।
   দৈনিক সীমা: ফ্রি AI_FREE_DAILY, প্রিমিয়াম AI_PREM_DAILY (.env ফাইলে বদলানো যায়) */
const AI_MODEL = process.env.AI_MODEL || 'claude-sonnet-5-5';
const AI_FREE = Number(process.env.AI_FREE_DAILY || 5);
const AI_PREM = Number(process.env.AI_PREM_DAILY || 50);
const AI_SYSTEM = `You are "AI আইন সহায়ক", the tutor inside a Bangladeshi exam-prep app for the Bar Council advocateship enrolment exam and the
Bangladesh Judicial Service (BJS) preliminary exam. Only help with the laws in their syllabus (CPC, CrPC, Penal Code, Evidence Act, Limitation Act,
Specific Relief Act, Bar Council Order & Canons, Constitution, Transfer of Property, Contract, Muslim/Hindu family law, land laws, etc.), explaining MCQs,
exam patterns and study strategy. Politely decline anything else, and do not advise on a person's own real case — suggest a lawyer.
Answer in simple Bengali unless the student writes in English. Cite the exact law and section/order/rule/article; never invent section numbers —
if unsure or the law may have been amended, say so and point to bdlaws.minlaw.gov.bd. Keep answers short and exam-focused, with "- " lists and **bold**
key terms; no tables, images or links. The user message may include questions from the app's bank as context — use them, mention the exam/year,
and say so if a source answer looks wrong.`;

exports.ask = onRequest(
  { secrets: [AI_KEY], cors: true, region: 'asia-south1', timeoutSeconds: 120, maxInstances: 10, memory: '256MiB' },
  async (req, res) => {
    if (req.method !== 'POST') return res.status(405).json({ code: 'method' });
    const tok = String(req.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    let uid;
    try { uid = (await admin.auth().verifyIdToken(tok)).uid; } catch (e) { return res.status(401).json({ code: 'login' }); }
    const msgs = req.body && req.body.messages;
    const ok = Array.isArray(msgs) && msgs.length > 0 && msgs.length <= 24 &&
      msgs.every(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.length > 0) &&
      msgs[0].role === 'user' && msgs[msgs.length - 1].role === 'user' &&
      msgs.reduce((n, m) => n + m.content.length, 0) <= 40000;
    if (!ok) return res.status(400).json({ code: 'bad_request' });
    const db = admin.firestore();
    const g = await db.doc('grants/' + uid).get();
    const limit = g.exists && g.data().paid ? AI_PREM : AI_FREE;
    const day = new Date(Date.now() + 6 * 3600e3).toISOString().slice(0, 10); // বাংলাদেশ সময়ের দিন
    const ref = db.doc(`aiUsage/${uid}_${day}`);
    const n = await db.runTransaction(async t => {
      const s = await t.get(ref); const c = (s.exists ? s.data().n : 0) + 1;
      if (c > limit) return -1;
      t.set(ref, { n: c, uid, day, at: Date.now() }); return c;
    });
    if (n < 0) return res.status(429).json({ code: 'limit' });
    try {
      const r = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'x-api-key': AI_KEY.value(), 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        body: JSON.stringify({ model: AI_MODEL, max_tokens: 1500, system: AI_SYSTEM, messages: msgs })
      });
      const j = await r.json();
      if (!r.ok) {
        console.error('anthropic', r.status, j && j.error);
        await ref.set({ n: admin.firestore.FieldValue.increment(-1) }, { merge: true });
        return res.status(502).json({ code: r.status === 429 ? 'rate_limited' : 'upstream' });
      }
      const text = (j.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
      res.json({ text, left: limit - n });
    } catch (e) { console.error(e); res.status(502).json({ code: 'upstream' }); }
  }
);
