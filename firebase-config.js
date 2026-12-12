// Replace the placeholder strings below with your values from Firebase Console -> Project Settings -> Your apps
const firebaseConfig = {
  apiKey: "YOUR_API_KEY",
  authDomain: "bhagavad-gita-quiz-c8a7b.firebaseapp.com",
  databaseURL: "https://bhagavad-gita-quiz-c8a7b-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "bhagavad-gita-quiz-c8a7b",
  storageBucket: "bhagavad-gita-quiz-c8a7b.firebasestorage.app",
  messagingSenderId: "YOUR_SENDER_ID",
  appId: "YOUR_APP_ID"
};

firebase.initializeApp(firebaseConfig);
const db = firebase.database();

// 30 Separate Team Access Codes (Team size is never displayed anywhere)
const TEAM_CODES = {
  "GITA-T01": "Team A",
  "GITA-T02": "Team B",
  "GITA-T03": "Team C",
  "GITA-T04": "Team D",
  "GITA-T05": "Team E",
  "GITA-T06": "Team F",
  "GITA-T07": "Team G",
  "GITA-T08": "Team H",
  "GITA-T09": "Team I",
  "GITA-T10": "Team J",
  "GITA-T11": "Team K",
  "GITA-T12": "Team L",
  "GITA-T13": "Team M",
  "GITA-T14": "Team N",
  "GITA-T15": "Team O",
  "GITA-T16": "Team P",
  "GITA-T17": "Team Q",
  "GITA-T18": "Team R",
  "GITA-T19": "Team S",
  "GITA-T20": "Team T",
  "GITA-T21": "Team U",
  "GITA-T22": "Team V",
  "GITA-T23": "Team W",
  "GITA-T24": "Team X",
  "GITA-T25": "Team Y",
  "GITA-T26": "Team Z",
  "GITA-T27": "Team AA",
  "GITA-T28": "Team AB",
  "GITA-T29": "Team AC",
  "GITA-T30": "Team AD"
};
