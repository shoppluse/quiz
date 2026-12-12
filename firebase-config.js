const firebaseConfig = {
  apiKey: "AIzaSyDX1MgKvRqda6E3Xc15Ji5DiGWcgT148rk",
  authDomain: "bhagavad-gita-quiz-c8a7b.firebaseapp.com",
  databaseURL: "https://bhagavad-gita-quiz-c8a7b-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "bhagavad-gita-quiz-c8a7b",
  storageBucket: "bhagavad-gita-quiz-c8a7b.firebasestorage.app",
  messagingSenderId: "724496692534",
  appId: "1:724496692534:web:c89d50cd0479ccb5b12f97",
  measurementId: "G-BPCWCJYYCW"
};

firebase.initializeApp(firebaseConfig);
const db = firebase.database();
