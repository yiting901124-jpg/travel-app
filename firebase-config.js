// Firebase 主控台「專案設定 → 你的應用程式」裡的 firebaseConfig。
// 這些值不是密碼，放在網頁裡是正常的；資料安全由 firestore.rules 把關。
export const firebaseConfig = {
  apiKey: 'AIzaSyCGlXpEqsbGRdBOEA7vmvFEy2SDj8qmEn0',
  authDomain: 'traevl.firebaseapp.com',
  projectId: 'traevl',
  storageBucket: 'traevl.firebasestorage.app',
  messagingSenderId: '796807045091',
  appId: '1:796807045091:web:4ee9fd49f9fa0595574ad6',
};

// App Check 用的 reCAPTCHA Enterprise 網站金鑰（Google Cloud 主控台 → reCAPTCHA 建立）。留空表示不啟用。
export const recaptchaSiteKey = '6LdfuUkuAAAAAFbYywYUnxxslwPVqmBNrZqONQvZ';
