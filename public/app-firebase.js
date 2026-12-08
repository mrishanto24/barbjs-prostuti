/* বার কাউন্সিল প্রস্তুতি — Firebase সংযোগ (লগইন, ডাটাবেস, ফাইল আপলোড, পড়ে শোনানো)
   এই ফাইল সাধারণত বদলানোর দরকার নেই। সেটিংস থাকে firebase-config.js-এ। */
(function () {
  'use strict';
  var V = '10.14.1', B = 'https://www.gstatic.com/firebasejs/' + V + '/';
  var CFG = window.FIREBASE_CONFIG || {};
  var ADMINS = (window.ADMIN_EMAILS || []).map(function (e) { return String(e).trim().toLowerCase(); });
  var ready = null, F = {}, authUser = null, authKnown;
  var authReady = new Promise(function (r) { authKnown = r; });

  function init() {
    if (ready) return ready;
    ready = Promise.all([
      import(B + 'firebase-app.js'), import(B + 'firebase-auth.js'),
      import(B + 'firebase-firestore.js'), import(B + 'firebase-storage.js')
    ]).then(function (m) {
      F.app = m[0].initializeApp(CFG); F.A = m[1]; F.S = m[2]; F.ST = m[3];
      F.auth = F.A.getAuth(F.app); F.auth.languageCode = 'bn';
      F.db = F.S.getFirestore(F.app);
      try { F.storage = F.ST.getStorage(F.app); } catch (e) { F.storage = null; }
      F.A.onAuthStateChanged(F.auth, function (u) {
        var prev = authUser; authUser = u; paintAuth();
        if (!authKnownDone) { authKnownDone = true; authKnown(u); }
        else if ((u && u.uid) !== (prev && prev.uid) && !HOLD) location.reload();
      });
      return F;
    });
    return ready;
  }
  var authKnownDone = false, HOLD = false;

  /* ---------- ডাটাবেস ---------- */
  function err(e) {
    var map = { 'permission-denied': 'invalid_argument', 'resource-exhausted': 'resource_exhausted', 'unauthenticated': 'invalid_argument' };
    var x = new Error((e && e.message) || 'error'); x.code = map[e && e.code] || (e && e.code) || 'unknown'; throw x;
  }
  var clean = function (d) { return JSON.parse(JSON.stringify(d)); };
  function snap(s) { return { id: s.id, exists: s.exists(), data: function () { return s.data(); } }; }
  function mkDoc(r) {
    return {
      id: r.id,
      get: function () { return F.S.getDoc(r).then(snap, err); },
      set: function (d) { return F.S.setDoc(r, clean(d)).catch(err); },
      delete: function () { return F.S.deleteDoc(r).catch(err); },
      onSnapshot: function (cb, eb) { return F.S.onSnapshot(r, function (s) { cb(snap(s)); }, eb); }
    };
  }
  var db = {
    doc: function (p) { return mkDoc(F.S.doc(F.db, p)); },
    collection: function (p) {
      var c = F.S.collection(F.db, p);
      return {
        doc: function (id) { return mkDoc(id ? F.S.doc(c, id) : F.S.doc(c)); },
        onSnapshot: function (cb, eb) { return F.S.onSnapshot(c, function (s) { cb({ docs: s.docs.map(snap) }); }, eb); }
      };
    }
  };

  /* ---------- ব্যবহারকারী ---------- */
  var isAdmin = function (u) { return !!(u && u.email && u.emailVerified && ADMINS.indexOf(u.email.toLowerCase()) >= 0); };
  var user = {
    id: function () { return authReady.then(function (u) { return u ? u.uid : null; }); },
    isOwner: function () { return authReady.then(isAdmin); },
    canEdit: function () { return authReady.then(isAdmin); },
    can: function () { return authReady.then(function (u) { return !!u; }); },
    me: function () { return authReady.then(function (u) { return u ? { name: u.displayName || u.email || u.phoneNumber || '' } : null; }); }
  };

  /* ---------- ফাইল আপলোড (শুধু এডমিন) ---------- */
  var assets = {
    upload: function (file) {
      if (!F.storage) { var e = new Error('storage'); e.code = 'storage_off'; return Promise.reject(e); }
      var name = Date.now() + '-' + String(file.name || 'file').replace(/[^\w.\-]+/g, '_').slice(-80);
      var r = F.ST.ref(F.storage, 'uploads/' + name);
      return F.ST.uploadBytes(r, file, { contentType: file.type || undefined })
        .then(function () { return F.ST.getDownloadURL(r); })
        .then(function (url) { return { id: url }; });
    }
  };

  /* ---------- পড়ে শোনানো (ব্রাউজারের বাংলা কণ্ঠ) ---------- */
  function pickVoice() {
    return new Promise(function (res) {
      if (!('speechSynthesis' in window)) return res(null);
      var find = function () { return speechSynthesis.getVoices().filter(function (v) { return /^bn/i.test(v.lang); })[0] || null; };
      var v = find(); if (v) return res(v);
      var done = false;
      speechSynthesis.addEventListener('voiceschanged', function () { if (!done) { done = true; res(find()); } });
      setTimeout(function () { if (!done) { done = true; res(find()); } }, 1500);
    });
  }
  function makeTTS(voice) {
    var listeners = [], state = 'idle', finish = null;
    var set = function (s) { state = s; listeners.forEach(function (f) { try { f({ state: s }); } catch (e) {} }); };
    return {
      onState: function (f) { listeners.push(f); },
      speak: function (lines) {
        speechSynthesis.cancel();
        return new Promise(function (resolve) {
          finish = function () { finish = null; set('idle'); resolve(); };
          var i = 0;
          var next = function () {
            if (!finish) return;
            if (i >= lines.length) return finish();
            var u = new SpeechSynthesisUtterance(lines[i++].text);
            u.voice = voice; u.lang = voice.lang; u.rate = 0.95;
            u.onend = next; u.onerror = function () { if (finish) finish(); };
            speechSynthesis.speak(u);
          };
          set('speaking'); next();
        });
      },
      pause: function () { speechSynthesis.pause(); set('paused'); },
      resume: function () { speechSynthesis.resume(); set('speaking'); },
      stop: function () { var f = finish; finish = null; speechSynthesis.cancel(); if (f) { set('idle'); } }
    };
  }

  /* ---------- AI সহায়ক (Cloud Function 'ask') ---------- */
  function aiErr(code) { var e = new Error(code); e.code = code; return e; }
  function sample(input, opts) {
    opts = opts || {};
    var msgs = typeof input === 'string' ? [{ role: 'user', content: input }] : input;
    var url = window.AI_URL || ('https://asia-south1-' + CFG.projectId + '.cloudfunctions.net/ask');
    return authReady.then(function () {
      var u = authUser;
      if (!u) { if (window.openLogin) openLogin(); throw aiErr('login'); }
      return u.getIdToken();
    }).then(function (tok) {
      return fetch(url, { method: 'POST', signal: opts.signal, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tok }, body: JSON.stringify({ messages: msgs }) });
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) throw aiErr(j.code || (r.status === 429 ? 'limit' : 'upstream'));
        if (opts.onText) try { opts.onText({ text: j.text || '', delta: j.text || '' }); } catch (e) {}
        return { text: j.text || '', truncated: false };
      });
    }).catch(function (e) { if (e && e.name === 'AbortError') throw aiErr('aborted'); throw e && e.code ? e : aiErr('network'); });
  }

  window.claude = {
    use: function (name) {
      if (!CFG.apiKey) return Promise.reject(new Error('firebase-config.js পূরণ করা হয়নি'));
      return init().then(function () {
        if (name === 'db') return db;
        if (name === 'user') return user;
        if (name === 'assets') return assets;
        if (name === 'sample') return window.AI_ENABLED === false ? null : sample;
        if (name === 'tts') return pickVoice().then(function (v) { return v ? makeTTS(v) : null; });
        return null;
      });
    }
  };

  /* ---------- লগইন UI ---------- */
  var css = '.authbtn{display:inline-flex;align-items:center;border:1px solid rgba(255,255,255,.35);background:#f1cf86;color:#4a1219;border-radius:999px;padding:6px 16px;min-height:40px;font:inherit;font-weight:700;font-size:15px;cursor:pointer}' +
    '.authbtn.out{background:transparent;color:#fbf4ef;font-weight:600}' +
    '.lgwrap{position:fixed;inset:0;z-index:100;background:rgba(30,10,14,.55);display:grid;place-items:center;padding:16px}' +
    '.lgbox{background:#fffdf9;color:#2b1b17;border-radius:20px;max-width:420px;width:100%;padding:24px;box-shadow:0 20px 60px rgba(0,0,0,.3);max-height:92vh;overflow:auto}' +
    '.lgbox h2{margin:0 0 4px;font-family:"Hind Siliguri",sans-serif;color:#7a1f2b;font-weight:700;font-size:26px}' +
    '.lgbox p.lgsub{margin:0 0 16px;color:#6b5d57;font-size:14px}' +
    '.lgtabs{display:flex;gap:4px;background:#f3ebe4;border-radius:12px;padding:4px;margin-bottom:14px}' +
    '.lgtabs button{flex:1;border:0;background:transparent;border-radius:9px;padding:8px 4px;font:inherit;font-weight:600;font-size:14px;color:#6b5d57;cursor:pointer}' +
    '.lgtabs button[aria-selected=true]{background:#fff;color:#7a1f2b;box-shadow:0 1px 4px rgba(0,0,0,.08)}' +
    '.lgbox label{display:block;font-size:13px;color:#6b5d57;margin:10px 0 4px}' +
    '.lgbox input{width:100%;box-sizing:border-box;border:1px solid #e2d6cc;background:#f8f2ec;border-radius:10px;padding:11px 12px;font:inherit;font-size:16px}' +
    '.lgbtn{width:100%;margin-top:14px;border:0;border-radius:12px;padding:12px;font:inherit;font-weight:700;font-size:16px;background:#7a1f2b;color:#fff;cursor:pointer}' +
    '.lgbtn.g{background:#fff;color:#2b1b17;border:1px solid #e2d6cc;display:flex;align-items:center;justify-content:center;gap:10px}' +
    '.lgbtn:disabled{opacity:.6}.lglink{background:none;border:0;color:#7a1f2b;font:inherit;font-size:14px;padding:6px 0;cursor:pointer;text-decoration:underline}' +
    '.lgmsg{margin-top:12px;font-size:14px;color:#a2271b}.lgmsg.ok{color:#2e7d4f}.lgor{text-align:center;color:#9a8b84;font-size:13px;margin:14px 0 2px}' +
    '.lgx{float:right;border:0;background:none;font-size:22px;color:#6b5d57;cursor:pointer;line-height:1}' +
    '.phrow{display:flex;gap:6px}.phrow span{display:grid;place-items:center;padding:0 10px;background:#efe6de;border-radius:10px;font-weight:600}';
  function addCss() { var s = document.createElement('style'); s.textContent = css; document.head.appendChild(s); }

  function paintAuth() {
    var b = document.getElementById('authBtn');
    if (!b) {
      var host = document.querySelector('.top-r') || document.querySelector('.ab-r'); if (!host) return;
      b = document.createElement('button'); b.id = 'authBtn'; b.type = 'button'; b.className = 'authbtn';
      host.insertBefore(b, host.firstChild);
      b.onclick = function () { authUser ? logout() : openLogin(); };
    }
    b.textContent = authUser ? 'লগআউট' : 'লগইন';
    b.classList.toggle('out', !!authUser);
  }
  function logout() { if (confirm('লগআউট করবেন?')) init().then(function () { F.A.signOut(F.auth); }); }

  var TAB = 'email', MODE = 'in', confirmRes = null, verifier = null;
  function msg(t, ok) { var m = document.getElementById('lgMsg'); if (m) { m.textContent = t || ''; m.className = 'lgmsg' + (ok ? ' ok' : ''); } }
  var AERR = {
    'auth/invalid-email': 'ইমেইলটি সঠিক নয়।', 'auth/invalid-credential': 'ইমেইল বা পাসওয়ার্ড মেলেনি।', 'auth/wrong-password': 'পাসওয়ার্ড মেলেনি।',
    'auth/user-not-found': 'এই ইমেইলে কোনো অ্যাকাউন্ট নেই। “নতুন অ্যাকাউন্ট” বেছে নিন।', 'auth/email-already-in-use': 'এই ইমেইলে আগেই অ্যাকাউন্ট আছে; লগইন করুন।',
    'auth/weak-password': 'পাসওয়ার্ড অন্তত ৬ অক্ষরের দিন।', 'auth/too-many-requests': 'অনেকবার চেষ্টা হয়েছে; কিছুক্ষণ পরে আবার চেষ্টা করুন।',
    'auth/invalid-phone-number': 'মোবাইল নম্বরটি সঠিক নয়।', 'auth/invalid-verification-code': 'কোডটি মেলেনি।', 'auth/code-expired': 'কোডের মেয়াদ শেষ; আবার কোড পাঠান।',
    'auth/popup-closed-by-user': 'লগইন বাতিল হয়েছে।', 'auth/operation-not-allowed': 'এই লগইন পদ্ধতি এখনো চালু করা হয়নি (এডমিনকে জানান)।',
    'auth/unauthorized-domain': 'এই ডোমেইন Firebase-এ অনুমোদিত নয় (Authentication → Settings → Authorized domains-এ যোগ করুন)।',
    'auth/quota-exceeded': 'আজকের SMS সীমা শেষ; অন্য পদ্ধতিতে লগইন করুন।', 'auth/billing-not-enabled': 'মোবাইল OTP চালু করতে Firebase-এ Blaze প্ল্যান লাগবে।'
  };
  var aerr = function (e) { return AERR[e && e.code] || ('লগইন হয়নি' + (e && e.code ? ' (' + e.code + ')' : '') + '।'); };

  function render() {
    var box = document.getElementById('lgBox'); if (!box) return;
    var h = '<button class="lgx" aria-label="বন্ধ করুন" id="lgX">×</button><h2>লগইন</h2><p class="lgsub">লগইন করলে স্কোর ও অগ্রগতি সব ডিভাইসে থাকবে, আর প্রিমিয়াম নিতে পারবেন।</p>' +
      '<button class="lgbtn g" id="lgG"><svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>Google দিয়ে লগইন</button>' +
      '<div class="lgor">অথবা</div><div class="lgtabs" role="tablist"><button role="tab" data-lt="email" aria-selected="' + (TAB === 'email') + '">ইমেইল</button><button role="tab" data-lt="phone" aria-selected="' + (TAB === 'phone') + '">মোবাইল নম্বর</button></div>';
    if (TAB === 'email') {
      h += (MODE === 'up' ? '<label for="lgN">আপনার নাম</label><input id="lgN" autocomplete="name">' : '') +
        '<label for="lgE">ইমেইল</label><input id="lgE" type="email" autocomplete="email">' +
        (MODE !== 'reset' ? '<label for="lgP">পাসওয়ার্ড</label><input id="lgP" type="password" autocomplete="' + (MODE === 'up' ? 'new-password' : 'current-password') + '">' : '') +
        '<button class="lgbtn" id="lgGo">' + (MODE === 'up' ? 'অ্যাকাউন্ট খুলুন' : MODE === 'reset' ? 'রিসেট লিংক পাঠান' : 'লগইন') + '</button>' +
        '<div>' + (MODE === 'in' ? '<button class="lglink" data-mode="up">নতুন অ্যাকাউন্ট খুলুন</button> · <button class="lglink" data-mode="reset">পাসওয়ার্ড ভুলে গেছেন?</button>' : '<button class="lglink" data-mode="in">← লগইনে ফিরুন</button>') + '</div>';
    } else {
      h += confirmRes
        ? '<label for="lgC">SMS-এ আসা ৬ অঙ্কের কোড</label><input id="lgC" inputmode="numeric" autocomplete="one-time-code" maxlength="6"><button class="lgbtn" id="lgVf">যাচাই করুন</button><button class="lglink" id="lgRe">নম্বর বদলান / আবার পাঠান</button>'
        : '<label for="lgPh">মোবাইল নম্বর</label><div class="phrow"><span>+৮৮০</span><input id="lgPh" inputmode="tel" placeholder="1XXXXXXXXX" autocomplete="tel-national"></div><button class="lgbtn" id="lgSend">কোড পাঠান</button><div id="lgCap"></div>';
    }
    h += '<div class="lgmsg" id="lgMsg" role="status"></div>';
    box.innerHTML = h;
  }
  function openLogin() {
    if (!CFG.apiKey) { alert('firebase-config.js এখনো পূরণ করা হয়নি।'); return; }
    init();
    var w = document.getElementById('lgWrap');
    if (!w) {
      w = document.createElement('div'); w.id = 'lgWrap'; w.className = 'lgwrap';
      w.innerHTML = '<div class="lgbox" id="lgBox" role="dialog" aria-modal="true" aria-label="লগইন"></div>';
      document.body.appendChild(w);
      w.addEventListener('click', onClick);
    }
    w.hidden = false; render();
  }
  function closeLogin() { var w = document.getElementById('lgWrap'); if (w) w.hidden = true; }
  var val = function (id) { var e = document.getElementById(id); return e ? e.value.trim() : ''; };
  function busy(b, on) { if (b) b.disabled = on; }

  function onClick(e) {
    var t = e.target;
    if (t.id === 'lgWrap' || t.id === 'lgX') return closeLogin();
    var lt = t.closest('[data-lt]'); if (lt) { TAB = lt.dataset.lt; return render(); }
    var md = t.closest('[data-mode]'); if (md) { MODE = md.dataset.mode; return render(); }
    var b = t.closest('button'); if (!b) return;
    init().then(function () {
      var A = F.A;
      if (b.id === 'lgG') {
        busy(b, true); msg('');
        var p = new A.GoogleAuthProvider();
        A.signInWithPopup(F.auth, p).then(closeLogin).catch(function (er) {
          if (er && (er.code === 'auth/popup-blocked' || er.code === 'auth/operation-not-supported-in-this-environment')) return A.signInWithRedirect(F.auth, p);
          msg(aerr(er)); busy(b, false);
        });
      }
      if (b.id === 'lgGo') {
        var em = val('lgE'), pw = val('lgP');
        if (!em) return msg('ইমেইল লিখুন।');
        busy(b, true); msg('');
        var job = MODE === 'reset' ? A.sendPasswordResetEmail(F.auth, em).then(function () { msg('রিসেট লিংক ইমেইলে পাঠানো হয়েছে।', true); })
          : MODE === 'up' ? (HOLD = true, A.createUserWithEmailAndPassword)(F.auth, em, pw).then(function (c) { var n = val('lgN'); return (n ? A.updateProfile(c.user, { displayName: n }) : null); }).then(function () { location.reload(); })
          : A.signInWithEmailAndPassword(F.auth, em, pw).then(closeLogin);
        job.catch(function (er) { HOLD = false; msg(aerr(er)); }).then(function () { busy(b, false); });
      }
      if (b.id === 'lgSend') {
        var n = val('lgPh').replace(/[^\d]/g, '').replace(/^(880|0)/, '');
        if (!/^1\d{9}$/.test(n)) return msg('১০ অঙ্কের নম্বর দিন, যেমন 17XXXXXXXX।');
        busy(b, true); msg('কোড পাঠানো হচ্ছে…', true);
        try { if (verifier) verifier.clear(); } catch (x) {}
        verifier = new A.RecaptchaVerifier(F.auth, 'lgCap', { size: 'invisible' });
        A.signInWithPhoneNumber(F.auth, '+880' + n, verifier).then(function (r) { confirmRes = r; render(); msg('কোড পাঠানো হয়েছে।', true); })
          .catch(function (er) { msg(aerr(er)); busy(b, false); });
      }
      if (b.id === 'lgVf') {
        var c = val('lgC'); if (!/^\d{6}$/.test(c)) return msg('৬ অঙ্কের কোড দিন।');
        busy(b, true);
        confirmRes.confirm(c).then(function () { confirmRes = null; closeLogin(); }).catch(function (er) { msg(aerr(er)); busy(b, false); });
      }
      if (b.id === 'lgRe') { confirmRes = null; render(); }
    });
  }
  window.openLogin = openLogin;
  window.fbIdToken = function () { return authReady.then(function () { if (!authUser) { openLogin(); throw new Error('login'); } return authUser.getIdToken(); }); };
  document.addEventListener('click', function (e) {
    if (e.target.closest('[data-logout]')) { logout(); return; }
    var c = e.target.closest('#syncChip,[data-login]');
    if (c && !authUser && (c.hasAttribute('data-login') || c.dataset.sync === 'local')) openLogin();
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeLogin(); });
  document.addEventListener('DOMContentLoaded', function () { addCss(); paintAuth(); if (CFG.apiKey) init(); });
})();
