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
  getDocs,
  setDoc,
  deleteDoc,
  onSnapshot,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/12.6.0/firebase-firestore.js";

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

function toast(message) {
  const el = $("toast");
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

  progress = snap.exists() ? snap.data() : defaultProgress();

  const valid = new Set(words.map(w => w.id));

  progress.cycleIds = (
    Array.isArray(progress.cycleIds)
      ? progress.cycleIds
      : []
  ).filter(id => valid.has(id));

  const already = new Set(progress.cycleIds);

  for (const w of words) {
    if (!already.has(w.id)) {
      progress.cycleIds.push(w.id);
    }
  }

  progress.position = Math.max(
    0,
    Math.min(Number(progress.position) || 0, progress.cycleIds.length)
  );

  progress.correctInWord = Number(progress.correctInWord) || 0;

  progress.repeatTarget = [1, 2, 3].includes(
    Number(progress.repeatTarget)
  ) ? Number(progress.repeatTarget) : 1;

  progress.cycleNumber = Math.max(
    1,
    Number(progress.cycleNumber) || 1
  );

  $("repeat-select").value = String(progress.repeatTarget);

  await saveProgress();
}

async function saveProgress() {
  if (!currentUser || !progress) return;

  await setDoc(doc(db, "progress", currentUser.uid), {
    cycleIds: progress.cycleIds,
    position: progress.position,
    correctInWord: progress.correctInWord,
    repeatTarget: progress.repeatTarget,
    cycleNumber: progress.cycleNumber,
    updatedAt: serverTimestamp()
  }, { merge: true });
}

function currentWord() {
  if (!progress || progress.position >= progress.cycleIds.length) {
    return null;
  }

  return words.find(
    w => w.id === progress.cycleIds[progress.position]
  ) || null;
}
function render() {
  $("word-count").textContent = words.length;
  $("stat-total").textContent = words.length;
  $("library-total").textContent = `${words.length} words`;
  $("stat-repeat").textContent = `${progress?.repeatTarget || 1}×`;
  $("cycle-label").textContent = `CYCLE ${progress?.cycleNumber || 1}`;

  $("word-chips").innerHTML = "";

  for (const w of words) {
    const chip = document.createElement("span");
    chip.className = "word-chip";
    chip.textContent = w.word;
    $("word-chips").appendChild(chip);
  }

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
      del.addEventListener("click", () => removeWord(w));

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

  $("empty-state").classList.toggle("hidden", words.length !== 0);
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

  $("watermark").textContent = w.word;
  $("answer").value = "";

  $("feedback").className = "feedback";
  $("feedback").textContent = "Take your time. Accuracy comes first.";

  $("answer").focus({ preventScroll: true });
}

async function advanceIfDone() {
  if (progress.position >= progress.cycleIds.length) {
    progress.cycleNumber += 1;
    progress.position = 0;
    progress.correctInWord = 0;
  }

  await saveProgress();
  render();
}

async function checkAnswer() {
  const w = currentWord();
  if (!w) return;

  const typed = cleanWord($("answer").value);

  if (!typed) {
    $("feedback").className = "feedback error";
    $("feedback").textContent = "Type the spelling first.";
    return;
  }

  if (norm(typed) !== norm(w.word)) {
    $("feedback").className = "feedback error";
    $("feedback").textContent =
      "Not quite. Check the spelling and try again.";

    $("answer").select();
    return;
  }

  progress.correctInWord += 1;

  if (progress.correctInWord >= progress.repeatTarget) {
    progress.position += 1;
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
      `Correct! ${progress.repeatTarget - progress.correctInWord} more correct tries for this word.`;

    await saveProgress();

    $("repeat-text").textContent =
      `CORRECT ${progress.correctInWord} / ${progress.repeatTarget}`;

    $("answer").value = "";
    $("answer").focus();
  }
}

function showError(err) {
  console.error(err);
  toast(err?.message || "Something went wrong. Please try again.");
}

async function removeWord(w) {
  if (!isAdmin ||
      !confirm(`Remove "${w.word}" from the shared library?`)) {
    return;
  }

  try {
    await deleteDoc(doc(db, "words", w.id));
    toast("Word removed.");
  } catch (e) {
    showError(e);
  }
}
$("login-form").addEventListener("submit", async e => {
  e.preventDefault();
  $("login-error").textContent = "Logging in...";

  try {
    await signInWithEmailAndPassword(
      auth,
      $("email").value.trim(),
      $("password").value
    );
  } catch (err) {
    console.error("LOGIN ERROR:", err);

    $("login-error").textContent =
      `${err.code}: ${err.message}`;
  }
});

$("forgot-btn").addEventListener("click", async () => {
  const email = $("email").value.trim();

  if (!email) {
    $("login-error").textContent =
      "Enter your email first, then choose Forgot password.";
    return;
  }

  try {
    await sendPasswordResetEmail(auth, email);

    $("login-error").textContent =
      "Password reset email sent. Check your inbox.";

  } catch (e) {
    $("login-error").textContent =
      `${e.code}: ${e.message}`;
  }
});

$("logout-btn").addEventListener("click", () => {
  signOut(auth).catch(showError);
});

$("check-btn").addEventListener("click", () => {
  checkAnswer().catch(showError);
});

$("answer").addEventListener("keydown", e => {
  if (e.key === "Enter") {
    checkAnswer().catch(showError);
  }
});

$("skip-btn").addEventListener("click", () => {
  const w = currentWord();
  if (!w) return;

  $("feedback").className = "feedback";
  $("feedback").textContent =
    "This word stays in your cycle. Try it whenever you're ready.";

  $("answer").value = "";
  $("answer").focus();
});

$("repeat-select").addEventListener("change", async e => {
  progress.repeatTarget = Number(e.target.value);
  progress.correctInWord = 0;

  await saveProgress();
  render();
  toast("Practice setting saved.");
});

$("restart-btn").addEventListener("click", async () => {
  progress.position = 0;
  progress.correctInWord = 0;

  await saveProgress();
  render();
});

$("add-word-form").addEventListener("submit", async e => {
  e.preventDefault();

  const word = cleanWord($("new-word").value);
  const confirmWord = cleanWord($("confirm-word").value);

  const feedback = $("add-feedback");
  feedback.className = "feedback small";

  if (!word || !confirmWord) return;

  if (norm(word) !== norm(confirmWord)) {
    feedback.className = "feedback small error";
    feedback.textContent = "The two spellings do not match.";
    return;
  }

  if (!/^[\p{L}][\p{L}'’-]*$/u.test(word)) {
    feedback.className = "feedback small error";
    feedback.textContent =
      "Enter one word using letters only.";
    return;
  }

  const id = norm(word).replaceAll("/", "_");

  try {
    await setDoc(doc(db, "words", id), {
      word,
      normalized: norm(word),
      addedBy: currentUser.uid,
      createdAt: serverTimestamp()
    });

    feedback.className = "feedback small success";
    feedback.textContent =
      "Added to the shared library for everyone.";

    $("new-word").value = "";
    $("confirm-word").value = "";

  } catch (err) {
    feedback.className = "feedback small error";
    feedback.textContent =
      `${err.code}: ${err.message}`;
  }
});

onAuthStateChanged(auth, async user => {
  if (unsubscribeWords) {
    unsubscribeWords();
    unsubscribeWords = null;
  }

  currentUser = user;
  progress = null;
  words = [];
  isAdmin = false;

  if (!user) {
    showLogin();
    return;
  }

  try {
    const adminSnap = await getDoc(
      doc(db, "admins", user.uid)
    );

    isAdmin = adminSnap.exists();

    showApp();

    unsubscribeWords = onSnapshot(
      collection(db, "words"),
      async snap => {
        words = snap.docs.map(d => ({
          id: d.id,
          ...d.data()
        })).sort((a, b) => {
          const ta = a.createdAt?.toMillis?.() || 0;
          const tb = b.createdAt?.toMillis?.() || 0;

          return ta - tb || a.word.localeCompare(b.word);
        });

        if (!progress) {
          await loadProgress();
        } else {
          const valid = new Set(words.map(w => w.id));

          progress.cycleIds =
            progress.cycleIds.filter(id => valid.has(id));

          const known = new Set(progress.cycleIds);

          for (const w of words) {
            if (!known.has(w.id)) {
              progress.cycleIds.push(w.id);
            }
          }

          if (progress.position > progress.cycleIds.length) {
            progress.position = progress.cycleIds.length;
          }

          await saveProgress();
        }

        render();
      },
      showError
    );

  } catch (err) {
    showError(err);
    await signOut(auth);
  }
});
