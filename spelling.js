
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

// FIREBASE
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

// Live WPM session stats and Bangla meaning cache
let sessionStartedAt = null;
let completedTypedChars = 0;
let currentAcceptedChars = 0;
let meaningRequestId = 0;

const meaningCache = new Map();

// SPELLING GUIDE SETUP
function setupSpellingGuide() {
  const input = $("answer");

  if (!input) return;

  let wrapper = input.closest(".answer-wrap");

  if (!wrapper) {
    wrapper = document.createElement("div");
    wrapper.className = "answer-wrap";

    input.parentNode.insertBefore(wrapper, input);
    wrapper.appendChild(input);
  }

  let guide = wrapper.querySelector(".word-guide");

  if (!guide) {
    guide = document.createElement("div");
    guide.className = "word-guide";

    const typed = document.createElement("span");
    typed.id = "typed-prefix";
    typed.className = "typed-prefix";

    const watermark = document.createElement("span");
    watermark.id = "watermark";
    watermark.className = "watermark";

    guide.append(typed, watermark);
    wrapper.appendChild(guide);

  } else {
    if (!$("typed-prefix")) {
      const typed = document.createElement("span");
      typed.id = "typed-prefix";
      typed.className = "typed-prefix";
      guide.prepend(typed);
    }

    if (!$("watermark")) {
      const watermark = document.createElement("span");
      watermark.id = "watermark";
      watermark.className = "watermark";
      guide.appendChild(watermark);
    }
  }
}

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

// BANGLA MEANING - MULTIPLE ONLINE TRANSLATIONS
async function loadBanglaMeaning(word) {
  const output = $("word-meaning");
  if (!output) return;

  const key = norm(word);
  const requestId = ++meaningRequestId;

  if (!key) {
    output.textContent = "বাংলা অর্থ এখানে দেখা যাবে।";
    return;
  }

  if (meaningCache.has(key)) {
    displayMeanings(output, meaningCache.get(key));
    return;
  }

  output.textContent = "একাধিক বাংলা অর্থ খোঁজা হচ্ছে...";

  try {
    const url =
      `https://api.mymemory.translated.net/get?q=${encodeURIComponent(key)}&langpair=en%7Cbn`;

    const response = await fetch(url);

    if (!response.ok) {
      throw new Error("Translation service unavailable");
    }

    const data = await response.json();

    const translations = [];

    // Collect multiple translations from online matches
    if (Array.isArray(data.matches)) {
      data.matches.forEach(item => {
        const meaning = item.translation?.trim();

        if (
          meaning &&
          meaning.toLowerCase() !== key &&
          !translations.includes(meaning)
        ) {
          translations.push(meaning);
        }
      });
    }

    // Add the main translation
    const mainMeaning =
      data.responseData?.translatedText?.trim();

    if (
      mainMeaning &&
      !translations.includes(mainMeaning)
    ) {
      translations.unshift(mainMeaning);
    }

    const finalMeanings = translations
      .filter(Boolean)
      .slice(0, 6);

    if (!finalMeanings.length) {
      throw new Error("No meaning found");
    }

    meaningCache.set(key, finalMeanings);

    if (requestId === meaningRequestId) {
      displayMeanings(output, finalMeanings);
    }

  } catch (error) {
    console.error("Meaning error:", error);

    if (requestId === meaningRequestId) {
      output.textContent =
        "এই শব্দের বাংলা অর্থ এখন পাওয়া যাচ্ছে না।";
    }
  }
}

// DISPLAY MULTIPLE MEANINGS
function displayMeanings(output, meanings) {
  output.innerHTML = "";

  meanings.forEach((meaning, index) => {
    const item = document.createElement("span");

    item.className = "meaning-item";
    item.textContent = `${index + 1}. ${meaning}`;

    output.appendChild(item);
  });
}

// WORDS PER MINUTE
function updateWpm() {
  const output = $("stat-wpm");
  if (!output) return;

  if (!sessionStartedAt) {
    output.textContent = "0";
    return;
  }

  const elapsedMinutes = Math.max(
    (Date.now() - sessionStartedAt) / 60000,
    1 / 60
  );

  const typedChars =
    completedTypedChars + currentAcceptedChars;

  const wpm = Math.round(
    (typedChars / 5) / elapsedMinutes
  );

  output.textContent = String(wpm);
}

// RESET SPELLING DISPLAY
function resetSpellingDisplay(word) {
  $("answer").value = "";
  $("typed-prefix").textContent = "";
  $("watermark").textContent = word || "";
}

// RENDER
function render() {
  setupSpellingGuide();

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

  // ADMIN WORD LIST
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
    ? Math.min(
        progress.position,
        progress.cycleIds.length
      )
    : 0;

  $("stat-done").textContent =
    `${done}/${progress?.cycleIds.length || words.length}`;

  const w = currentWord();

  $("empty-state").classList.toggle(
    "hidden",
    words.length !== 0
  );

  $("practice-content").classList.toggle(
    "hidden",
    !w
  );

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

  currentAcceptedChars = 0;

  loadBanglaMeaning(w.word);
  updateWpm();

  $("feedback").className = "feedback";

  $("feedback").textContent =
    "Take your time. Accuracy comes first.";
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

  // Reject incorrect letters
  if (accepted !== attempted) {
    input.value = accepted;

    $("feedback").className = "feedback error";

    $("feedback").textContent =
      "Incorrect letter. Try again.";
  }

  // Typed letters become bold
  $("typed-prefix").textContent = accepted;

  currentAcceptedChars = accepted.length;

  if (accepted.length > 0 && !sessionStartedAt) {
    sessionStartedAt = Date.now();
  }

  updateWpm();

  // Remaining letters stay faint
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

  if (!sessionStartedAt) {
    sessionStartedAt = Date.now();
  }

  completedTypedChars += typed.length;
  currentAcceptedChars = 0;

  updateWpm();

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

    currentAcceptedChars = 0;

    updateWpm();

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
  const normalized = word.toLocaleLowerCase();

  // Valid words that may be missing from the dictionary API
  const extraValidWords = new Set([
    "greek",
    "bengali",
    "bangla",
    "sunday",
    "monday",
    "tuesday",
    "wednesday",
    "thursday",
    "friday",
    "saturday",
    "january",
    "february",
    "march",
    "april",
    "may",
    "june",
    "july",
    "august",
    "september",
    "october",
    "november",
    "olympic",
    "december"
  ]);

  if (extraValidWords.has(normalized)) {
    return true;
  }

  try {
    const response = await fetch(
      `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(normalized)}`
    );

    if (!response.ok) return false;

    const data = await response.json();

    return Array.isArray(data) &&
      data.some(entry =>
        Array.isArray(entry.meanings) &&
        entry.meanings.length > 0
      );

  } catch (error) {
    throw new TypeError("Dictionary connection failed.");
  }
}

// LOGIN FORM
$("login-form").addEventListener("submit", async e => {
  e.preventDefault();

  $("login-error").textContent = "Logging in...";

  try {
    await signInWithEmailAndPassword(
      auth,
      $("email").value.trim(),
      $("password").value
    );

    $("login-error").textContent = "";

  } catch (err) {
    console.error("Login error:", err);

    if (
      err.code === "auth/invalid-credential" ||
      err.code === "auth/wrong-password" ||
      err.code === "auth/user-not-found" ||
      err.code === "auth/too-many-requests"
    ) {
      $("login-error").textContent =
        "Incorrect email or password. If you don't have an account, please contact the developer.";

    } else {
      $("login-error").textContent =
        "Login failed. Please try again later.";
    }
  }
});

// FORGOT PASSWORD
$("forgot-btn").addEventListener("click", async () => {
  const email = $("email").value.trim();

  if (!email) {
    $("login-error").textContent =
      "Please enter your email address first.";

    return;
  }

  try {
    await sendPasswordResetEmail(auth, email);

    $("login-error").textContent =
      "Password reset email sent. Please check your inbox.";

  } catch (err) {
    console.error(err);

    if (err.code === "auth/invalid-email") {
      $("login-error").textContent =
        "Please enter a valid email address.";

    } else {
      $("login-error").textContent =
        "Unable to send password reset email. Please try again.";
    }
  }
});

// LOGOUT
$("logout-btn").addEventListener("click", () => {
  signOut(auth).catch(showError);
});

// SPELLING EVENTS
setupSpellingGuide();

setInterval(updateWpm, 1000);

$("answer").addEventListener(
  "input",
  updateSpellingInput
);

$("check-btn").addEventListener("click", () => {
  checkAnswer().catch(showError);
});

$("answer").addEventListener("keydown", e => {
  if (e.key === "Enter") {
    checkAnswer().catch(showError);
  }
});

// SKIP
$("skip-btn").addEventListener("click", () => {
  const w = currentWord();
  if (!w) return;

  $("feedback").className = "feedback";

  $("feedback").textContent =
    "This word stays in your cycle.";

  resetSpellingDisplay(w.word);

  currentAcceptedChars = 0;

  updateWpm();

  $("answer").focus();
});

// REPETITION SETTING
$("repeat-select").addEventListener(
  "change",
  async e => {
    progress.repeatTarget = Number(e.target.value);
    progress.correctInWord = 0;

    await saveProgress();

    render();

    toast("Practice setting saved.");
  }
);

// RESTART
$("restart-btn").addEventListener("click", async () => {
  progress.position = 0;
  progress.correctInWord = 0;

  await saveProgress();

  render();
});

// ADD WORD
$("add-word-form").addEventListener(
  "submit",
  async e => {
    e.preventDefault();

    const input = $("new-word");
    const feedback = $("add-feedback");
    const button = $("add-word-btn");

    const word = cleanWord(input.value);

    feedback.className = "feedback small";

    if (!word) {
      feedback.textContent = "Enter a word first.";
      return;
    }

    if (!/^[a-zA-Z]+(?:['-][a-zA-Z]+)*$/.test(word)) {
      feedback.className = "feedback small error";

      feedback.textContent =
        "Enter one valid English word.";

      return;
    }

    const normalized = norm(word);
    const id = normalized.replaceAll("/", "_");

    button.disabled = true;
    button.textContent = "Checking...";

    try {
      const valid = await isDictionaryWord(word);

      if (!valid) {
        feedback.className = "feedback small error";

        feedback.textContent =
          "Invalid word or incorrect spelling.";

        return;
      }

      await runTransaction(db, async transaction => {
        const wordRef = doc(db, "words", id);

        const existing = await transaction.get(wordRef);

        if (existing.exists()) {
          throw new Error("DUPLICATE_WORD");
        }

        transaction.set(wordRef, {
          word,
          normalized,
          addedBy: currentUser.uid,
          createdAt: serverTimestamp()
        });
      });

      feedback.className = "feedback small success";

      feedback.textContent =
        "Word successfully added to shared library.";

      input.value = "";
      input.focus();

    } catch (err) {
      feedback.className = "feedback small error";

      if (err.message === "DUPLICATE_WORD") {
        feedback.textContent =
          "Duplicate word! This word already exists.";

      } else if (err instanceof TypeError) {
        feedback.textContent =
          "Dictionary connection failed. Check your internet.";

      } else {
        feedback.textContent =
          `${err.code || "Error"}: ${err.message}`;
      }

    } finally {
      button.disabled = false;

      button.textContent =
        "Add to shared library +";
    }
  }
);

// FIREBASE AUTH STATE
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

          return ta - tb ||
            a.word.localeCompare(b.word);
        });

        if (!progress) {
          await loadProgress();

        } else {
          const valid = new Set(words.map(w => w.id));

          progress.cycleIds =
            progress.cycleIds.filter(
              id => valid.has(id)
            );

          const known = new Set(progress.cycleIds);

          for (const w of words) {
            if (!known.has(w.id)) {
              progress.cycleIds.push(w.id);
            }
          }

          if (
            progress.position >
            progress.cycleIds.length
          ) {
            progress.position =
              progress.cycleIds.length;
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
