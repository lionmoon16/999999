// =====================================
// 三關三場景（每關一個提問者、2題通關）
// + 小老師提示（靠近按 H）
// + 倒數計時、答對星星、答錯冒汗+抖動
// + 場景切換淡入淡出
// + 結算畫面：正確率/提示次數/超時次數 + 徽章（掉落動畫）
// + 金牌/鑽石：背景煙火
// + 新手引導：進入遊戲自動顯示，空白鍵翻頁，? 可再次開啟
//
// 檔案需求：
//  - questions.csv (stage,npc,question,answer,correct_feedback,wrong_feedback,hint)
//  - bg1.png, bg2.png, bg3.png
// =====================================

// ---------- Tutorial ----------
let showTutorial = true;
let tutorialStep = 0;
const tutorialPages = [
  {
    title: "🎯 遊戲目標",
    text: "通過三個場景，回答提問者的加法問題。\n每一關需要答對 2 題，才能前往下一關！"
  },
  {
    title: "🎮 操作方式",
    text: "← / →：移動（角色不動，背景移動）\nEnter：送出答案\nH：向小老師請求提示"
  },
  {
    title: "⭐ 學習回饋",
    text: "答對：星星動畫\n答錯：可再作答一次\n使用提示會影響徽章評價"
  }
];

// ---------- CSV ----------
let table;
let questionsByStage = { 1: [], 2: [], 3: [] };

// ---------- Game ----------
let gameState = "PLAY"; // PLAY | RESULT
let stage = 1;          // 1..3
let stageSolved = 0;    // 本關答對題數
const STAGE_NEED = 2;

let current = null;     // 目前題目物件 {q,a,ok,ng,hint}
let statusMsg = "";
let showHint = false;
let lockAnswer = true;

// ---------- Stats ----------
let correctCount = 0;
let totalAnswered = 0;
let hintUsedCount = 0;
let timeUpCount = 0;

// ---------- Timer ----------
const TIME_LIMIT = 10;
let timeLeft = TIME_LIMIT;
let lastTickMs = 0;
let timeUpTriggered = false;

// ---------- FX ----------
let okFlash = 0;
let shakeTime = 0;
let sweatTime = 0;
let stars = [];

// ---------- UI ----------
let inputBox, submitBtn, hintBtn, resetBtn;
let retryBtnTop, nextBtnTop, nextStageBtn;

// ---------- Backgrounds ----------
let bgImgs = {};
let bgOffsetX = 0;
let bgSpeed = 6;
let isWalking = false;
let camX = 0;

// ---------- Characters ----------
let player = { x: 0, y: 0, r: 50 };
let asker = { worldX: 700, screenX: 0, y: 0, r: 50 };
let helperNpc = { worldX: 420, screenX: 0, y: 0, r: 45 };

let inContactAsker = false;
let inContactAskerPrev = false;

// ---------- Scene transition ----------
let transition = {
  active: false,
  alpha: 0,
  dir: 0,
  nextStage: null
};

// ---------- Badge / Result ----------
let badge = { tier: "none", title: "", subtitle: "" };
let badgePulse = 0;

// Badge drop animation
let badgeDropY = -200;
let badgeVelY = 0;
let badgeTargetY = 0;
let badgeLanded = false;

// Fireworks (gold/diamond only)
let fireworks = [];
let fwTimer = 0;

function preload() {
  table = loadTable("questions.csv", "csv", "header");
  bgImgs[1] = loadImage("bg1.png");
  bgImgs[2] = loadImage("bg2.png");
  bgImgs[3] = loadImage("bg3.png");
}

function setup() {
  createCanvas(windowWidth, windowHeight);
  textFont("sans-serif");

  // Parse CSV: stage,npc,question,answer,correct_feedback,wrong_feedback,hint
  for (let r = 0; r < table.getRowCount(); r++) {
    const st = int(table.getString(r, "stage"));
    const item = {
      q: table.getString(r, "question"),
      a: table.getString(r, "answer"),
      ok: table.getString(r, "correct_feedback"),
      ng: table.getString(r, "wrong_feedback"),
      hint: table.getString(r, "hint"),
    };
    if (questionsByStage[st]) questionsByStage[st].push(item);
  }

  // UI bottom
  inputBox = createInput("");
  submitBtn = createButton("送出 (Enter)");
  hintBtn = createButton("提示(開/關)");
  resetBtn = createButton("重置");

  submitBtn.mousePressed(checkAnswer);
  hintBtn.mousePressed(() => {
    if (!current || gameState !== "PLAY") return;
    showHint = !showHint;
  });
  resetBtn.mousePressed(() => resetGame());

  // Top buttons above asker bubble
  retryBtnTop = createButton("再作答一次");
  retryBtnTop.hide();
  retryBtnTop.mousePressed(() => {
    if (!current || gameState !== "PLAY") return;
    statusMsg = "";
    lockAnswer = false;
    timeUpTriggered = false;
    resetTimer();
    inputBox.value("");
    submitBtn.removeAttribute("disabled");
    inputBox.removeAttribute("disabled");
    inputBox.elt.focus();
  });

  nextBtnTop = createButton("下一題");
  nextBtnTop.hide();
  nextBtnTop.mousePressed(() => {
    if (gameState !== "PLAY") return;
    drawNextQuestion();
  });

  nextStageBtn = createButton("前往下一關 →");
  nextStageBtn.hide();
  nextStageBtn.mousePressed(() => {
    if (stage < 3) startStageTransition(stage + 1);
  });

  layoutUI();
  resetGame();
}

function draw() {
  // Tutorial overlay has highest priority (except RESULT)
  if (gameState === "PLAY" && showTutorial) {
    drawTutorialOverlay();
    return;
  }

  if (gameState === "RESULT") {
    drawResultScreen();
    return;
  }

  updateAnchors();

  camX = -bgOffsetX;
  drawStageBackground();

  // movement (disable during transition)
  if (!transition.active) handleMovementKeys();
  else isWalking = false;

  // screen positions
  player.x = width * 0.5;
  asker.screenX = width * 0.5 + (asker.worldX - camX);
  helperNpc.screenX = width * 0.5 + (helperNpc.worldX - camX);

  // contact with asker
  inContactAskerPrev = inContactAsker;
  const dx = abs(player.x - asker.screenX);
  const dy = abs(player.y - asker.y);
  inContactAsker = dx < (player.r + asker.r) * 0.9 && dy < (player.r + asker.r) * 2.2;

  // enter contact => draw question
  if (!transition.active && inContactAsker && !inContactAskerPrev && !isStageCleared()) {
    if (!current) drawNextQuestion();
  }

  // timer update
  if (!transition.active && current && !lockAnswer) updateTimer();

  // fx decay
  okFlash = max(0, okFlash - 0.03);
  shakeTime = max(0, shakeTime - 0.02);
  sweatTime = max(0, sweatTime - 0.02);

  // stars
  updateStars();
  drawStars();

  // draw characters with style system
  drawCharacterByType("player", player.x, player.y, { walking: isWalking });

  // helper
  drawCharacterByType("helper", helperNpc.screenX, helperNpc.y, { pulse: true });

  // asker type by stage
  const askerType = stage === 1 ? "asker_forest" : stage === 2 ? "asker_fire" : "asker_ice";
  drawCharacterByType(askerType, asker.screenX, asker.y, {
    glow: okFlash,
    sweating: sweatTime > 0,
    shake: shakeTime > 0
  });

  // left yellow box fixed x=0, y follows player
  drawLeftYellowBoxFollowingPlayer();

  // bubble & buttons
  const showAskerUI = (inContactAsker || current || isStageCleared() || transition.active);
  if (showAskerUI) {
    const bubbleX = asker.screenX - width * 0.22;
    const bubbleY = height * 0.08;
    const bubbleW = width * 0.44;
    const bubbleH = height * 0.30;

    drawBubble(bubbleX, bubbleY, bubbleW, bubbleH, buildAskerText());

    const btnY = bubbleY - 42;
    retryBtnTop.position(bubbleX, btnY);
    nextBtnTop.position(bubbleX, btnY);
    nextStageBtn.position(bubbleX + 180, btnY);

    retryBtnTop.hide();
    nextBtnTop.hide();
    nextStageBtn.hide();

    if (!transition.active) {
      if (isStageCleared()) {
        if (stage < 3) nextStageBtn.show();
      } else if (current && lockAnswer && statusMsg) {
        const isCorrect = statusMsg === current.ok;
        if (isCorrect) nextBtnTop.show();
        else retryBtnTop.show();
      }
    }
  } else {
    retryBtnTop.hide();
    nextBtnTop.hide();
    nextStageBtn.hide();
  }

  // enable/disable answer input
  const enableAnswer = (!transition.active) && current && !lockAnswer && !isStageCleared();
  if (enableAnswer) {
    submitBtn.removeAttribute("disabled");
    inputBox.removeAttribute("disabled");
  } else {
    submitBtn.attribute("disabled", "");
    inputBox.attribute("disabled", "");
  }

  // footer
  fill(255);
  rect(0, height - 30, width, 30);
  fill(40);
  textSize(14);
  textAlign(LEFT, CENTER);
  text(
    `關卡 ${stage}/3｜←/→ 移動｜本關答對 ${stageSolved}/${STAGE_NEED}｜靠近小老師按 H 求助｜通關按 N 或按鈕｜按 ? 再看教學`,
    16,
    height - 15
  );

  if (isStageCleared() && !transition.active) drawStageClearedBanner();

  // transition overlay
  updateTransition();
  drawTransitionOverlay();
}

function keyPressed() {
  // Tutorial controls
  if (gameState === "PLAY" && showTutorial) {
    if (key === " ") {
      tutorialStep++;
      if (tutorialStep >= tutorialPages.length) {
        showTutorial = false;
        tutorialStep = 0;
      }
    }
    return;
  }

  // Open tutorial anytime with ?
  if (gameState === "PLAY" && !showTutorial && key === "?") {
    showTutorial = true;
    tutorialStep = 0;
    return;
  }

  // RESULT controls
  if (gameState === "RESULT") {
    if (key === "r" || key === "R") resetGame();
    return;
  }

  if (keyCode === ENTER) checkAnswer();

  // helper hint: near helper + H
  if ((key === "h" || key === "H") && isNearHelper() && !transition.active) {
    if (!current) {
      statusMsg = "小老師：要先有題目，我才能幫你喔！";
      return;
    }
    showHint = true;
    statusMsg = "小老師提示：請看提示內容～";
    hintUsedCount++;
  }

  // next stage shortcut
  if ((key === "n" || key === "N") && isStageCleared() && stage < 3 && !transition.active) {
    startStageTransition(stage + 1);
  }
}

function windowResized() {
  resizeCanvas(windowWidth, windowHeight);
  layoutUI();
}

// ------------------ Tutorial overlay ------------------
function drawTutorialOverlay() {
  // A simple nice background so tutorial isn't on blank
  background(30, 40, 60);
  fill(255, 255, 255, 20);
  rect(0, 0, width, height);

  // dim
  fill(0, 0, 0, 170);
  rect(0, 0, width, height);

  const boxW = min(520, width * 0.85);
  const boxH = 260;
  const x = width / 2 - boxW / 2;
  const y = height / 2 - boxH / 2;

  fill(255);
  rect(x, y, boxW, boxH, 20);

  fill(40);
  textAlign(CENTER, TOP);
  textSize(26);
  text(tutorialPages[tutorialStep].title, width / 2, y + 24);

  textAlign(CENTER, TOP);
  textSize(18);
  text(tutorialPages[tutorialStep].text, width / 2, y + 90);

  textSize(14);
  fill(120);
  text(`步驟 ${tutorialStep + 1} / ${tutorialPages.length}`, width / 2, y + boxH - 60);

  fill(60);
  textSize(16);
  if (tutorialStep < tutorialPages.length - 1) {
    text("按 空白鍵 繼續 →", width / 2, y + boxH - 30);
  } else {
    text("按 空白鍵 開始遊戲！", width / 2, y + boxH - 30);
  }
}

// ------------------ Stage / Transition ------------------
function isStageCleared() {
  return stageSolved >= STAGE_NEED;
}

function startStageTransition(nextSt) {
  if (nextSt < 1 || nextSt > 3) return;
  transition.active = true;
  transition.alpha = 0;
  transition.dir = +1;
  transition.nextStage = nextSt;
}

function updateTransition() {
  if (!transition.active) return;

  transition.alpha += 14 * transition.dir;
  transition.alpha = constrain(transition.alpha, 0, 255);

  if (transition.dir === +1 && transition.alpha >= 255) {
    applyStageSwitch(transition.nextStage);
    transition.dir = -1;
  } else if (transition.dir === -1 && transition.alpha <= 0) {
    transition.active = false;
    transition.nextStage = null;
  }
}

function drawTransitionOverlay() {
  if (!transition.active) return;
  noStroke();
  fill(0, transition.alpha);
  rect(0, 0, width, height);

  if (transition.alpha > 200) {
    fill(255);
    textAlign(CENTER, CENTER);
    textSize(20);
    text(`場景切換中… 前往關卡 ${transition.nextStage}`, width / 2, height / 2);
  }
}

function applyStageSwitch(nextSt) {
  stage = nextSt;
  stageSolved = 0;

  current = null;
  statusMsg = "";
  showHint = false;
  lockAnswer = true;

  timeUpTriggered = false;
  timeLeft = TIME_LIMIT;

  bgOffsetX = 0;

  submitBtn.attribute("disabled", "");
  inputBox.attribute("disabled", "");
  inputBox.value("");
}

// ------------------ Questions ------------------
function drawNextQuestion() {
  const pool = questionsByStage[stage] || [];
  if (pool.length < STAGE_NEED) {
    current = null;
    statusMsg = "題庫不足：每關至少要有 2 題（請檢查 questions.csv）";
    lockAnswer = true;
    return;
  }

  const idx = stageSolved; // 0 or 1
  if (idx >= STAGE_NEED) return;

  current = pool[idx];
  statusMsg = "";
  showHint = false;
  lockAnswer = false;

  resetTimer();
  inputBox.value("");
  submitBtn.removeAttribute("disabled");
  inputBox.removeAttribute("disabled");
  inputBox.elt.focus();
}

function checkAnswer() {
  if (!current || lockAnswer || isStageCleared() || transition.active) return;

  const userAns = (inputBox.value() || "").trim();
  if (!userAns) {
    statusMsg = "請先輸入答案喔～";
    return;
  }

  totalAnswered++;

  if (userAns === String(current.a).trim()) {
    statusMsg = current.ok;
    lockAnswer = true;

    correctCount++;
    stageSolved = min(STAGE_NEED, stageSolved + 1);

    okFlash = 1;
    spawnStars(18, asker.screenX, asker.y);

    if (isStageCleared()) {
      current = null;

      if (stage < 3) {
        statusMsg = `🎉 通關！你完成了關卡 ${stage}！`;
      } else {
        // finish all stages -> RESULT
        gameState = "RESULT";
        computeBadge();
        badgePulse = 0;

        // init badge drop + fireworks
        badgeTargetY = height * 0.30;
        badgeDropY = -200;
        badgeVelY = 0;
        badgeLanded = false;

        fireworks = [];
        fwTimer = 0;

        // lock inputs
        submitBtn.attribute("disabled", "");
        inputBox.attribute("disabled", "");
      }
    }
  } else {
    statusMsg = current.ng + `（你輸入：${userAns}）`;
    lockAnswer = true;

    shakeTime = 0.8;
    sweatTime = 1.2;
  }
}

// ------------------ Timer ------------------
function resetTimer() {
  timeLeft = TIME_LIMIT;
  lastTickMs = millis();
  timeUpTriggered = false;
}

function updateTimer() {
  if (!current || lockAnswer || timeUpTriggered) return;

  const now = millis();
  const dt = (now - lastTickMs) / 1000.0;
  lastTickMs = now;

  timeLeft -= dt;
  if (timeLeft <= 0) {
    timeLeft = 0;
    timeUpTriggered = true;
    onTimeUp();
  }
}

function onTimeUp() {
  if (!current) return;

  timeUpCount++;
  totalAnswered++;

  statusMsg = "⏰ 時間到！請按「再作答一次」。";
  lockAnswer = true;

  shakeTime = 0.8;
  sweatTime = 1.2;
}

// ------------------ Movement / Background ------------------
function handleMovementKeys() {
  isWalking = false;
  if (keyIsDown(LEFT_ARROW)) {
    bgOffsetX += bgSpeed;
    isWalking = true;
  }
  if (keyIsDown(RIGHT_ARROW)) {
    bgOffsetX -= bgSpeed;
    isWalking = true;
  }
}

function drawStageBackground() {
  const img = bgImgs[stage];
  if (!img) {
    background(200);
    return;
  }

  const scale = max(width / img.width, height / img.height);
  const drawW = img.width * scale;
  const drawH = img.height * scale;
  const y = (height - drawH) * 0.5;

  let x0 = bgOffsetX % drawW;
  if (x0 > 0) x0 -= drawW;

  // 3 tiles
  image(img, x0 - drawW, y, drawW, drawH);
  image(img, x0, y, drawW, drawH);
  image(img, x0 + drawW, y, drawW, drawH);

  // light overlay
  noStroke();
  fill(255, 255, 255, 35);
  rect(0, 0, width, height);
}

// ------------------ Layout / Positions ------------------
function updateAnchors() {
  const midY = height * 0.5;
  const sep = height * 0.10;

  player.y = midY + sep;
  player.r = min(width, height) * 0.06;

  asker.y = midY - sep;
  asker.r = min(width, height) * 0.06;

  helperNpc.y = midY - sep - 90;
  helperNpc.r = min(width, height) * 0.055;
}

function layoutUI() {
  const pad = 16;
  const uiY = height - 88;

  inputBox.position(pad, uiY);
  inputBox.size(min(260, width * 0.25), 36);
  inputBox.attribute("placeholder", "輸入答案…");

  submitBtn.position(pad + inputBox.width + 12, uiY);
  submitBtn.size(120, 36);

  hintBtn.position(submitBtn.x + submitBtn.width + 12, uiY);
  hintBtn.size(110, 36);

  resetBtn.position(hintBtn.x + hintBtn.width + 12, uiY);
  resetBtn.size(80, 36);
}

function isNearHelper() {
  const dx = abs(player.x - helperNpc.screenX);
  const dy = abs(player.y - helperNpc.y);
  return dx < (player.r + helperNpc.r) * 0.9 && dy < (player.r + helperNpc.r) * 2.2;
}

// ------------------ UI Text / Panels ------------------
function buildAskerText() {
  if (transition.active) return "場景切換中…";

  if (isStageCleared()) {
    if (stage < 3) return `✅ 你已通關關卡 ${stage}！\n按「前往下一關」或按 N。`;
    return `🏁 恭喜！你完成三關了！`;
  }

  if (!current) {
    return `關卡 ${stage}：\n靠近我開始答題（本關需答對 2 題）`;
  }

  let t = `關卡 ${stage}（第 ${stageSolved + 1} / ${STAGE_NEED} 題）\n`;
  t += `📘 題目：\n${current.q}\n`;
  if (!lockAnswer) t += `\n⏳ 剩餘時間：${ceil(timeLeft)} 秒`;

  if (statusMsg) t += `\n\n🗨️ 回饋：\n${statusMsg}`;
  else t += `\n\n請輸入答案後送出！`;

  if (showHint) t += `\n\n💡 提示：${current.hint}`;

  return t;
}

function drawStageClearedBanner() {
  push();
  noStroke();
  fill(0, 0, 0, 140);
  rect(width * 0.2, height * 0.45, width * 0.6, 70, 16);
  fill(255);
  textAlign(CENTER, CENTER);
  textSize(18);
  text(`🎉 關卡 ${stage} 通關！`, width * 0.5, height * 0.485);
  pop();
}

function drawLeftYellowBoxFollowingPlayer() {
  const pX = 0;
  const pad = 12;
  const pW = min(360, width * 0.38);
  const pH = 110;

  let pY = player.y - pH - 20;
  pY = constrain(pY, 16, height - 30 - pH - 16);

  push();
  noStroke();
  fill(255, 245, 160);
  rect(pX + pad, pY, pW, pH, 16);

  fill(40);
  textSize(16);
  textAlign(LEFT, TOP);
  text("玩家：\n我來回答！\n（把答案輸入下方）", pX + pad + 14, pY + 14, pW - 28, pH - 28);
  pop();
}

function drawBubble(x, y, w, h, msg) {
  push();
  noStroke();
  fill(255);
  rect(x, y, w, h, 16);
  fill(30);
  textSize(16);
  textAlign(LEFT, TOP);
  textWrap(WORD);
  text(msg, x + 16, y + 14, w - 32, h - 28);
  pop();
}

// ------------------ Stars (correct sparkle) ------------------
function spawnStars(n, originX, originY) {
  for (let i = 0; i < n; i++) {
    const a = random(-PI * 0.9, -PI * 0.1);
    const sp = random(3, 7);
    stars.push({
      x: originX,
      y: originY - 20,
      vx: cos(a) * sp + random(-1, 1),
      vy: sin(a) * sp,
      rot: random(TWO_PI),
      vr: random(-0.2, 0.2),
      life: int(random(45, 80)),
      size: random(10, 18),
    });
  }
}

function updateStars() {
  for (let i = stars.length - 1; i >= 0; i--) {
    const s = stars[i];
    s.x += s.vx;
    s.y += s.vy;
    s.vy += 0.12;
    s.rot += s.vr;
    s.life -= 1;
    if (s.life <= 0) stars.splice(i, 1);
  }
}

function drawStars() {
  for (const s of stars) {
    push();
    translate(s.x, s.y);
    rotate(s.rot);
    noStroke();
    fill(255, 215, 70, 200);
    drawStar(0, 0, s.size * 0.45, s.size, 5);
    pop();
  }
}

// ------------------ Result / Badge / Fireworks ------------------
function computeBadge() {
  const accuracy = totalAnswered === 0 ? 0 : (correctCount / totalAnswered) * 100;

  if (accuracy >= 95 && hintUsedCount === 0 && timeUpCount === 0) {
    badge.tier = "diamond";
    badge.title = "鑽石徽章";
    badge.subtitle = "完美通關！零提示、零超時";
  } else if (accuracy >= 90) {
    badge.tier = "gold";
    badge.title = "金牌徽章";
    badge.subtitle = "超強加法高手";
  } else if (accuracy >= 75) {
    badge.tier = "silver";
    badge.title = "銀牌徽章";
    badge.subtitle = "表現穩定，繼續加油";
  } else if (accuracy >= 50) {
    badge.tier = "bronze";
    badge.title = "銅牌徽章";
    badge.subtitle = "有進步！多練會更好";
  } else {
    badge.tier = "try";
    badge.title = "努力徽章";
    badge.subtitle = "別灰心，再挑戰一次！";
  }
}

function drawResultScreen() {
  background(30, 40, 60);

  const accuracy = totalAnswered === 0 ? 0 : Math.round((correctCount / totalAnswered) * 100);

  let comment = "";
  if (accuracy >= 90) comment = "🌟 表現優秀！你已熟練加法概念";
  else if (accuracy >= 70) comment = "👍 表現良好，繼續練習會更穩定";
  else if (accuracy >= 50) comment = "💪 還不錯，多利用提示學習";
  else comment = "📘 建議重新練習，慢慢來沒問題";

  badgePulse += 0.05;

  // Fireworks on gold/diamond
  const showFireworks = (badge.tier === "gold" || badge.tier === "diamond");
  if (showFireworks) {
    updateFireworks();
    drawFireworks();
  }

  // Badge drop animation
  badgeTargetY = height * 0.30;

  if (!badgeLanded) {
    badgeVelY += 1.3;
    badgeDropY += badgeVelY;

    if (badgeDropY >= badgeTargetY) {
      badgeDropY = badgeTargetY;
      badgeVelY *= -0.45;
      if (abs(badgeVelY) < 2) {
        badgeVelY = 0;
        badgeLanded = true;
      }
    }
  }

  push();
  fill(255);
  textAlign(CENTER, CENTER);

  textSize(36);
  text("📊 學習成果結算", width / 2, height * 0.12);

  // Badge
  drawBadge(width / 2, badgeDropY, 140, badge.tier, badgePulse);

  textSize(24);
  text(`🏆 ${badge.title}`, width / 2, height * 0.45);

  textSize(18);
  fill(230);
  text(badge.subtitle, width / 2, height * 0.50);

  // Data
  fill(255);
  textSize(20);
  text(`總作答題數：${totalAnswered}`, width / 2, height * 0.60);
  text(`答對題數：${correctCount}`, width / 2, height * 0.65);
  text(`正確率：${accuracy}%`, width / 2, height * 0.70);

  textSize(18);
  fill(220);
  text(`💡 使用提示次數：${hintUsedCount}`, width / 2, height * 0.78);
  text(`⏱️ 超時次數：${timeUpCount}`, width / 2, height * 0.83);

  // Comment
  fill(255);
  textSize(18);
  text(comment, width / 2, height * 0.90);

  // Restart
  fill(210);
  textSize(16);
  text("按 R 鍵重新開始遊戲", width / 2, height * 0.96);

  pop();
}

function drawBadge(x, y, size, tier, pulse) {
  push();
  translate(x, y);

  const ring = (sin(pulse) + 1) * 0.5;
  noFill();
  strokeWeight(6);

  let colMain, colDark;
  if (tier === "diamond") { colMain = color(200, 245, 255); colDark = color(90, 160, 200); }
  else if (tier === "gold") { colMain = color(255, 220, 80); colDark = color(180, 120, 20); }
  else if (tier === "silver") { colMain = color(220); colDark = color(140); }
  else if (tier === "bronze") { colMain = color(210, 140, 80); colDark = color(120, 70, 40); }
  else { colMain = color(255); colDark = color(120); }

  stroke(colMain);
  ellipse(0, 0, size + ring * 28, size + ring * 28);

  noStroke();
  fill(colMain);
  ellipse(0, 0, size, size);

  fill(colDark);
  ellipse(0, 0, size * 0.78, size * 0.78);

  fill(255);
  drawStar(0, 0, size * 0.18, size * 0.34, 5);

  // ribbons
  fill(colMain);
  rectMode(CENTER);
  rect(-size * 0.12, size * 0.48, size * 0.14, size * 0.38, 8);
  rect(size * 0.12, size * 0.48, size * 0.14, size * 0.38, 8);

  pop();
}

// Fireworks
function spawnFirework() {
  const startX = random(width * 0.15, width * 0.85);
  const startY = height + 20;
  const targetX = startX + random(-120, 120);
  const targetY = random(height * 0.15, height * 0.45);

  fireworks.push({
    phase: "rise",
    x: startX,
    y: startY,
    vx: (targetX - startX) * 0.02,
    vy: (targetY - startY) * 0.02,
    trail: [],
    particles: [],
  });
}

function explodeFirework(fw) {
  const n = int(random(40, 70));
  for (let i = 0; i < n; i++) {
    const ang = random(TWO_PI);
    const sp = random(2, 6);
    fw.particles.push({
      x: fw.x,
      y: fw.y,
      vx: cos(ang) * sp,
      vy: sin(ang) * sp,
      life: int(random(40, 80)),
      size: random(2, 5),
    });
  }
  fw.phase = "boom";
}

function updateFireworks() {
  fwTimer++;
  if (fwTimer % 25 === 0 && fireworks.length < 8) spawnFirework();

  for (let i = fireworks.length - 1; i >= 0; i--) {
    const fw = fireworks[i];

    if (fw.phase === "rise") {
      fw.x += fw.vx;
      fw.y += fw.vy;

      fw.trail.push({ x: fw.x, y: fw.y });
      if (fw.trail.length > 18) fw.trail.shift();

      if (fw.trail.length > 10 && random() < 0.06) explodeFirework(fw);
    } else {
      for (let p = fw.particles.length - 1; p >= 0; p--) {
        const pt = fw.particles[p];
        pt.x += pt.vx;
        pt.y += pt.vy;
        pt.vy += 0.06;
        pt.vx *= 0.99;
        pt.vy *= 0.99;
        pt.life -= 1;
        if (pt.life <= 0) fw.particles.splice(p, 1);
      }
      if (fw.particles.length === 0) fireworks.splice(i, 1);
    }
  }
}

function drawFireworks() {
  push();
  blendMode(ADD);

  for (const fw of fireworks) {
    if (fw.phase === "rise") {
      noFill();
      strokeWeight(3);
      for (let i = 0; i < fw.trail.length; i++) {
        const t = fw.trail[i];
        const a = map(i, 0, fw.trail.length - 1, 0, 180);
        stroke(255, 255, 255, a);
        point(t.x, t.y);
      }
    } else {
      noStroke();
      for (const pt of fw.particles) {
        const a = map(pt.life, 0, 80, 0, 220);
        fill(255, 255, 255, a);
        ellipse(pt.x, pt.y, pt.size, pt.size);
      }
    }
  }

  blendMode(BLEND);
  pop();
}

// ------------------ Reset ------------------
function resetGame() {
  gameState = "PLAY";
  stage = 1;
  stageSolved = 0;

  current = null;
  statusMsg = "";
  showHint = false;
  lockAnswer = true;

  correctCount = 0;
  totalAnswered = 0;
  hintUsedCount = 0;
  timeUpCount = 0;

  timeLeft = TIME_LIMIT;
  lastTickMs = millis();
  timeUpTriggered = false;

  okFlash = 0;
  shakeTime = 0;
  sweatTime = 0;
  stars = [];

  bgOffsetX = 0;

  transition.active = false;
  transition.alpha = 0;
  transition.dir = 0;
  transition.nextStage = null;

  // result/badge
  badge = { tier: "none", title: "", subtitle: "" };
  badgePulse = 0;
  badgeDropY = -200;
  badgeVelY = 0;
  badgeTargetY = height * 0.30;
  badgeLanded = false;

  fireworks = [];
  fwTimer = 0;

  // tutorial resets on full reset
  showTutorial = true;
  tutorialStep = 0;

  submitBtn.attribute("disabled", "");
  inputBox.attribute("disabled", "");
  inputBox.value("");
}

// =======================================================
// Character Visual System (p5.js)
// Types: "player", "asker_forest", "asker_fire", "asker_ice", "helper"
// opts: walking, glow(0..1), sweating, shake, pulse
// =======================================================

function drawCharacterByType(type, x, y, opts = {}) {
  const walking = !!opts.walking;
  const glow = opts.glow || 0;
  const sweating = !!opts.sweating;
  const shake = !!opts.shake;
  const pulse = !!opts.pulse;

  const sx = shake ? sin(frameCount * 0.9) * 8 : 0;

  push();
  translate(x + sx, y);

  // shadow
  noStroke();
  fill(0, 25);
  ellipse(0, 95, 90, 22);

  // glow
  if (glow > 0) {
    fill(255, 230, 80, 120 * glow);
    ellipse(0, 35, 140, 140);
  }

  if (type === "player") drawPlayer(walking);
  else if (type === "asker_forest") drawAskerForest(sweating);
  else if (type === "asker_fire") drawAskerFire(sweating);
  else if (type === "asker_ice") drawAskerIce(sweating);
  else if (type === "helper") drawHelper(pulse);
  else drawFallback(type, sweating);

  pop();
}

// PLAYER
function drawPlayer(walking) {
  const outline = color(51);
  const headCol = color(255);
  const bodyCol = color(74, 144, 226);
  const packCol = color(139, 87, 42);

  // Backpack
  noStroke();
  fill(packCol);
  rectMode(CENTER);
  rect(-34, 42, 20, 38, 8);

  // Body
  fill(bodyCol);
  rect(0, 40, 80, 90, 16);

  // Strap
  stroke(255, 255, 255, 180);
  strokeWeight(4);
  line(-18, 10, 18, 70);
  noStroke();

  // Legs
  const legSwing = walking ? sin(frameCount * 0.35) * 18 : 0;
  stroke(outline);
  strokeWeight(6);
  line(-18, 78, -18 + legSwing, 102);
  line(18, 78, 18 - legSwing, 102);

  // Arms
  line(-40, 35, -58, 52);
  line(40, 35, 58, 52);
  noStroke();

  // Head
  fill(headCol);
  ellipse(0, -10, 70, 70);

  // Face
  fill(0);
  ellipse(-12, -16, 8, 10);
  ellipse(12, -16, 8, 10);
  noFill();
  stroke(0);
  strokeWeight(3);
  arc(0, 2, 24, 16, PI, TWO_PI);
  noStroke();

  fill(40);
  textAlign(CENTER, CENTER);
  textSize(12);
  text("玩家", 0, 120);
}

// ASKER FOREST
function drawAskerForest(sweating) {
  const outline = color(46, 77, 44);
  const bodyCol = color(107, 191, 89);
  const leafCol = color(76, 175, 80);
  const headCol = color(255, 243, 224);

  noStroke();
  fill(bodyCol);
  rectMode(CENTER);
  rect(0, 40, 80, 90, 16);

  // leaves
  fill(leafCol);
  triangle(-10, -54, -30, -30, -5, -28);
  triangle(10, -54, 5, -28, 30, -30);
  ellipse(0, -40, 22, 14);

  fill(headCol);
  ellipse(0, -10, 70, 70);

  if (sweating) drawSweatDrop(26, -40);

  fill(0);
  ellipse(-12, -16, 8, 10);
  ellipse(12, -16, 8, 10);
  noFill();
  stroke(0);
  strokeWeight(3);
  arc(0, 4, 24, 16, PI, TWO_PI);
  noStroke();

  stroke(outline);
  strokeWeight(2);
  noFill();
  rect(0, 40, 80, 90, 16);
  noStroke();

  fill(40);
  textAlign(CENTER, CENTER);
  textSize(12);
  text("森林守護者", 0, 120);
}

// ASKER FIRE
function drawAskerFire(sweating) {
  const bodyCol = color(255, 112, 67);
  const flameOuter = color(255, 61, 0);
  const flameInner = color(255, 209, 128);

  noStroke();
  fill(bodyCol);
  rectMode(CENTER);
  rect(0, 40, 80, 90, 16);

  drawFlame(0, -55, 44, flameOuter, flameInner);

  fill(255);
  ellipse(0, -10, 70, 70);

  if (sweating) drawSweatDrop(26, -40);

  fill(0);
  ellipse(-12, -16, 8, 10);
  ellipse(12, -16, 8, 10);

  stroke(0);
  strokeWeight(3);
  line(-14, -28, -2, -24);
  line(14, -28, 2, -24);
  noStroke();

  noFill();
  stroke(0);
  strokeWeight(3);
  arc(0, 6, 22, 14, 0, PI);
  noStroke();

  fill(40);
  textAlign(CENTER, CENTER);
  textSize(12);
  text("火焰挑戰者", 0, 120);
}

function drawFlame(cx, cy, s, outerCol, innerCol) {
  push();
  translate(cx, cy);
  noStroke();
  fill(outerCol);
  beginShape();
  vertex(0, -s);
  bezierVertex(s * 0.65, -s * 0.3, s * 0.65, s * 0.45, 0, s * 0.6);
  bezierVertex(-s * 0.65, s * 0.45, -s * 0.65, -s * 0.3, 0, -s);
  endShape(CLOSE);

  fill(innerCol);
  beginShape();
  vertex(0, -s * 0.65);
  bezierVertex(s * 0.42, -s * 0.2, s * 0.35, s * 0.28, 0, s * 0.35);
  bezierVertex(-s * 0.35, s * 0.28, -s * 0.42, -s * 0.2, 0, -s * 0.65);
  endShape(CLOSE);
  pop();
}

// ASKER ICE
function drawAskerIce(sweating) {
  const bodyCol = color(129, 212, 250);
  const crystalCol = color(225, 245, 254);
  const shadowCol = color(2, 136, 209);

  noStroke();
  fill(bodyCol);
  rectMode(CENTER);
  rect(0, 40, 80, 90, 16);

  // crystal
  push();
  translate(0, -55);
  rotate(PI / 4);
  fill(crystalCol);
  rect(0, 0, 26, 26, 6);
  fill(shadowCol);
  rect(3, 3, 18, 18, 5);
  pop();

  fill(255);
  ellipse(0, -10, 70, 70);

  if (sweating) drawSweatDrop(26, -40);

  fill(0);
  ellipse(-12, -16, 8, 10);
  ellipse(12, -16, 8, 10);

  stroke(0);
  strokeWeight(3);
  line(-10, 6, 10, 6);
  noStroke();

  fill(40);
  textAlign(CENTER, CENTER);
  textSize(12);
  text("冰晶智者", 0, 120);
}

// HELPER
function drawHelper(pulse) {
  const bodyCol = color(255, 241, 118);
  const bulbCol = color(255, 235, 59);
  const glowCol = color(255, 249, 196);

  noStroke();
  fill(bodyCol);
  rectMode(CENTER);
  rect(0, 40, 80, 90, 16);

  const g = pulse ? (sin(frameCount * 0.1) + 1) * 0.5 : 0.5;
  fill(glowCol);
  ellipse(0, -62, 70 + g * 18, 70 + g * 18);

  fill(bulbCol);
  ellipse(0, -62, 48, 48);
  fill(200, 180, 70);
  rect(0, -36, 22, 16, 5);

  fill(255);
  ellipse(0, -10, 70, 70);

  fill(0);
  ellipse(-12, -16, 8, 10);
  ellipse(12, -16, 8, 10);
  noFill();
  stroke(0);
  strokeWeight(3);
  arc(0, 4, 24, 16, PI, TWO_PI);
  noStroke();

  fill(40);
  textAlign(CENTER, CENTER);
  textSize(12);
  text("小老師", 0, 120);
}

function drawFallback(label, sweating) {
  noStroke();
  fill(200);
  rectMode(CENTER);
  rect(0, 40, 80, 90, 16);
  fill(255);
  ellipse(0, -10, 70, 70);
  if (sweating) drawSweatDrop(26, -40);

  fill(40);
  textAlign(CENTER, CENTER);
  textSize(12);
  text(label || "角色", 0, 120);
}

function drawSweatDrop(dx, dy) {
  const bob = sin(frameCount * 0.3) * 3;
  push();
  translate(dx, dy + bob);
  noStroke();
  fill(90, 170, 255, 200);
  ellipse(0, 10, 14, 18);
  triangle(-6, 10, 6, 10, 0, -4);
  pop();
}

// Star helper (used by stars + badge)
function drawStar(x, y, r1, r2, n) {
  push();
  translate(x, y);
  beginShape();
  for (let i = 0; i < n * 2; i++) {
    const ang = (PI * i) / n;
    const r = i % 2 === 0 ? r2 : r1;
    vertex(cos(ang) * r, sin(ang) * r);
  }
  endShape(CLOSE);
  pop();
}
