import { initializeApp } from "https://www.gstatic.com/firebasejs/12.6.0/firebase-app.js";

import {
  getAuth,
  signInWithEmailAndPassword,
  onAuthStateChanged,
  signOut,
  sendPasswordResetEmail
} from "https://www.gstatic.com/firebasejs/12.6.0/firebase-auth.js";

import {
  getFirestore,
  collection,
  doc,
  getDoc,
  setDoc,
  deleteDoc,
  onSnapshot,
  serverTimestamp,
  runTransaction
} from "https://www.gstatic.com/firebasejs/12.6.0/firebase-firestore.js";

// FIREBASE CONFIG
const firebaseConfig = {
  apiKey: "AIzaSyC1zJJvAQqOr3gXiDmYVVylMOnrZN11vb0",
  authDomain: "fh-spelling-practice.firebaseapp.com",
  projectId: "fh-spelling-practice",
  appId: "1:648208928616:web:6b2dcccc47a1aa66e990dd"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

const $ = id => document.getElementById(id);

let currentUser = null;
let isAdmin = false;
let words = [];
let progress = null;
let unsubscribeWords = null;
let toastTimer;

// HELPERS
function toast(message) {
  const el = $("toast");
  if (!el) return;

  el.textContent = message;
  el.classList.add("show");

  clearTimeout(toastTimer);

  toastTimer = setTimeout(() => {
    el.classList.remove("show");
  }, 2600);
}

function cleanWord(s) {
  return s.trim().replace(/\s+/g, " ");
}

function norm(s) {
  return cleanWord(s).toLocaleLowerCase();
}

function showError(err) {
  console.error(err);
  toast(err?.message || "Something went wrong.");
}

// LOGIN
function showLogin(error = "") {
  $("login-view").classList.remove("hidden");
  $("app-view").classList.add("hidden");
  $("user-area").classList.add("hidden");
  $("login-error").textContent = error;
}

function showApp() {
  $("login-view").classList.add("hidden");
  $("app-view").classList.remove("hidden");
  $("user-area").classList.remove("hidden");
  $("user-email").textContent = currentUser.email || "";
}

// PROGRESS
function defaultProgress() {
  return {
    cycleIds: words.map(w => w.id),
    position: 0,
    correctInWord: 0,
    repeatTarget: 1,
    cycleNumber: 1
  };
}

async function loadProgress() {
  const ref = doc(db, "progress", currentUser.uid);
  const snap = await getDoc(ref);

  progress = snap.exists()
    ? snap.data()
    : defaultProgress();

  const valid = new Set(words.map(w => w.id));

  progress.cycleIds = (
    Array.isArray(progress.cycleIds)
      ? progress.cycleIds
      : []
  ).filter(id => valid.has(id));

  const known = new Set(progress.cycleIds);

  for (const w of words) {
    if (!known.has(w.id)) {
      progress.cycleIds.push(w.id);
    }
  }

  progress.position = Math.max(
    0,
    Math.min(
      Number(progress.position) || 0,
      progress.cycleIds.length
    )
  );

  progress.correctInWord =
    Number(progress.correctInWord) || 0;

  progress.repeatTarget = [1, 2, 3].includes(
    Number(progress.repeatTarget)
  ) ? Number(progress.repeatTarget) : 1;

  progress.cycleNumber = Math.max(
    1,
    Number(progress.cycleNumber) || 1
  );

  $("repeat-select").value =
    String(progress.repeatTarget);

  await saveProgress();
}

async function saveProgress() {
  if (!currentUser || !progress) return;

  await setDoc(
    doc(db, "progress", currentUser.uid),
    {
      cycleIds: progress.cycleIds,
      position: progress.position,
      correctInWord: progress.correctInWord,
      repeatTarget: progress.repeatTarget,
      cycleNumber: progress.cycleNumber,
      updatedAt: serverTimestamp()
    },
    { merge: true }
  );
}

function currentWord() {
  if (
    !progress ||
    progress.position >= progress.cycleIds.length
  ) {
    return null;
  }

  return words.find(
    w => w.id === progress.cycleIds[progress.position]
  ) || null;
}

// UPDATE WORD DISPLAY
function resetSpellingDisplay(word) {
  $("answer").value = "";
  $("typed-prefix").textContent = "";
  $("watermark").textContent = word;
}

// RENDER
function render() {
  $("word-count").textContent = words.length;
  $("stat-total").textContent = words.length;

  $("library-total").textContent =
    `${words.length} words`;

  $("stat-repeat").textContent =
    `${progress?.repeatTarget || 1}×`;

  $("cycle-label").textContent =
    `CYCLE ${progress?.cycleNumber || 1}`;

  $("word-chips").innerHTML = "";

  for (const w of words) {
    const chip = document.createElement("span");
    chip.className = "word-chip";
    chip.textContent = w.word;
    $("word-chips").appendChild(chip);
  }

  // ADMIN
  if (isAdmin) {
    $("admin-tools").classList.remove("hidden");
    $("admin-word-list").innerHTML = "";

    for (const w of words) {
      const row = document.createElement("div");
      row.className = "admin-row";

      const name = document.createElement("span");
      name.textContent = w.word;

      const del = document.createElement("button");
      del.className = "delete-word";
      del.textContent = "Delete";

      del.addEventListener("click", () => {
        removeWord(w);
      });

      row.append(name, del);
      $("admin-word-list").appendChild(row);
    }
  } else {
    $("admin-tools").classList.add("hidden");
  }

  const done = progress
    ? Math.min(progress.position, progress.cycleIds.length)
    : 0;

  $("stat-done").textContent =
    `${done}/${progress?.cycleIds.length || words.length}`;

  const w = currentWord();

  $("empty-state").classList.toggle(
    "hidden",
    words.length !== 0
  );

  $("practice-content").classList.toggle("hidden", !w);

  $("cycle-complete").classList.toggle(
    "hidden",
    !progress || !!w || words.length === 0
  );

  if (!w) {
    $("progress-text").textContent =
      words.length ? "CYCLE COMPLETE" : "NO WORDS YET";

    $("progress-bar").style.width =
      words.length ? "100%" : "0%";

    return;
  }

  const total = progress.cycleIds.length;

  $("progress-text").textContent =
    `WORD ${progress.position + 1} OF ${total}`;

  $("repeat-text").textContent =
    `CORRECT ${progress.correctInWord} / ${progress.repeatTarget}`;

  $("progress-bar").style.width =
    `${(progress.position / total) * 100}%`;

  resetSpellingDisplay(w.word);

  $("feedback").className = "feedback";
  $("feedback").textContent =
    "Take your time. Accuracy comes first.";

  $("answer").focus({ preventScroll: true });
}

// SPELLING INPUT
function updateSpellingInput() {
  const w = currentWord();
  if (!w) return;

  const input = $("answer");
  const expected = w.word;
  const attempted = input.value;

  let accepted = "";

  for (
    let i = 0;
    i < attempted.length && i < expected.length;
    i++
  ) {
    if (
      attempted[i].toLocaleLowerCase() !==
      expected[i].toLocaleLowerCase()
    ) {
      break;
    }

    accepted += attempted[i];
  }

  // Wrong letters rejected
  if (accepted !== attempted) {
    input.value = accepted;

    $("feedback").className = "feedback error";
    $("feedback").textContent =
      "Incorrect letter. Try again.";
  }

  // Typed letters become bold
  $("typed-prefix").textContent = accepted;

  // Remaining letters stay as watermark
  $("watermark").textContent =
    expected.slice(accepted.length);
}

// CHECK ANSWER
async function checkAnswer() {
  const w = currentWord();
  if (!w) return;

  const typed = cleanWord($("answer").value);

  if (!typed) {
    $("feedback").className = "feedback error";
    $("feedback").textContent =
      "Type the spelling first.";
    return;
  }

  if (norm(typed) !== norm(w.word)) {
    $("feedback").className = "feedback error";
    $("feedback").textContent =
      "Incorrect spelling. Try again.";
    return;
  }

  progress.correctInWord++;

  if (progress.correctInWord >= progress.repeatTarget) {
    progress.position++;
    progress.correctInWord = 0;

    $("feedback").className = "feedback success";
    $("feedback").textContent =
      "Correct! Moving to the next word.";

    await saveProgress();

    setTimeout(() => {
      advanceIfDone().catch(showError);
    }, 450);

  } else {
    $("feedback").className = "feedback success";

    $("feedback").textContent =
      `Correct! ${
        progress.repeatTarget - progress.correctInWord
      } more correct tries.`;

    await saveProgress();

    $("repeat-text").textContent =
      `CORRECT ${progress.correctInWord} / ${progress.repeatTarget}`;

    resetSpellingDisplay(w.word);
    $("answer").focus();
  }
}

async function advanceIfDone() {
  if (progress.position >= progress.cycleIds.length) {
    progress.cycleNumber++;
    progress.position = 0;
    progress.correctInWord = 0;
  }

  await saveProgress();
  render();
}

// DELETE WORD
async function removeWord(w) {
  if (
    !isAdmin ||
    !confirm(`Remove "${w.word}" from the shared library?`)
  ) {
    return;
  }

  try {
    await deleteDoc(doc(db, "words", w.id));
    toast("Word removed.");
  } catch (err) {
    showError(err);
  }
}

// DICTIONARY VALIDATION
async function isDictionaryWord(word) {
  const response = await fetch(
    `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`
  );

  if (!response.ok) return false;

  const data = await response.json();

  return Array.isArray(data) &&
    data.some(entry =>
      Array.isArray(entry.meanings) &&
      entry.meanings.length > 0
    );
}
