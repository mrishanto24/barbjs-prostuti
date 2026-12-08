/* ===== আপনার Firebase সেটিংস =====
   Firebase Console → Project settings → General → "Your apps" → Web app → SDK setup → Config
   সেখান থেকে মানগুলো কপি করে নিচে বসান। */
window.FIREBASE_CONFIG = {
  apiKey: "AIzaSyCU6O4SN3BFlaQzuLUl-LyfwquMZRdxbcs",
  authDomain: "barbjs-prostuti.firebaseapp.com",
  projectId: "barbjs-prostuti",
  storageBucket: "barbjs-prostuti.firebasestorage.app",
  messagingSenderId: "1004839575261",
  appId: "1:1004839575261:web:2e3f50b6e2bae2920dc534"
};

/* এডমিন: এই ইমেইল দিয়ে লগইন করলে এডমিন প্যানেল খুলবে।
   একই ইমেইল firestore.rules আর storage.rules ফাইলেও বসাতে হবে। */
window.ADMIN_EMAILS = ["shanto242420@gmail.com"];


/* বিকাশ পেমেন্ট গেটওয়ে: functions চালু করে বিকাশের key বসানোর পর true করুন */
window.BKASH_ENABLED = false;

/* AI আইন সহায়ক: functions চালু করে ANTHROPIC_API_KEY বসানোর পর true করুন */
window.AI_ENABLED = false;
