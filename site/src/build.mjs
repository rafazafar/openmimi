import { pricing } from "./pricing.mjs";
import { readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { icons } from "@iconify-json/solar";
import { build } from "esbuild";

const base = "https://openmimi.zafar.dev";
const git = "https://github.com/rafazafar/openmimi";
const deploy = "https://deploy.workers.cloudflare.com/?url=" + git;
const locales = [
  ["en", "English", "/"],
  ["ja", "日本語", "/ja"],
  ["zh-Hans", "简体中文", "/zh"],
];
copyFileSync("../src/openmimi.svg", "public/openmimi.svg");
copyFileSync("../public/icon.svg", "public/icon.svg");
const mark = '<img src="/icon.svg" width="22" height="22" alt="">';
const icon = (name, style = "linear") =>
  '<svg aria-hidden="true" viewBox="0 0 24 24">' + icons.icons[name + "-" + style].body + "</svg>";
const arrow = icon("arrow-right-up");
const urls = [];
const save = (path, html) => {
  urls.push(base + path);
  writeFileSync("public" + (path === "/" ? "/index" : path) + ".html", html);
};
for (const [i, [lang, label, path]] of locales.entries()) {
  const t = (...values) => {
    if (values.length !== 3) throw Error("Missing translation: " + values[0]);
    return values[i];
  };
  const suffix = t("", "-ja", "-zh");
  const section = (id, title) => '<a href="#' + id + '">' + title + "</a>";
  const demo = t("Live demo", "デモ", "体验演示");
  const features = t("Features", "機能", "功能");
  const integrations = t("Integrations", "外部連携", "集成");
  const setup = t("Get started", "始める", "开始使用");
  const deployLabel = t("Deploy to Cloudflare", "Cloudflare にデプロイ", "部署到 Cloudflare");
  const nav =
    section("features", features) +
    section("integrations", integrations) +
    section("recorders", t("Recorders", "録音機器", "录音设备")) +
    section("pricing", t("Pricing", "料金", "费用")) +
    section("faq", t("FAQ", "よくある質問", "常见问题"));
  const title = t(
    "OpenMimi — Open-source meeting transcripts and AI notes",
    "OpenMimi — オープンソースの文字起こしと AI 議事録",
    "OpenMimi — 开源会议转写与 AI 纪要",
  );
  const description = t(
    "Record, transcribe and search your meetings. Get AI notes with links to the exact words, all in your own Cloudflare account.",
    "会議を録音して文字起こし。AI 議事録から、元の発言をすぐに確認できます。ご自身の Cloudflare アカウントで運用できます。",
    "录制、转写、搜索会议。点击 AI 纪要中的链接就能找到发言原文。部署在你自己的 Cloudflare 账户中。",
  );
  const altLinks = (routes) =>
    [...locales.map(([l], j) => [l, routes[j]]), ["x-default", routes[0]]]
      .map(([l, url]) => `<link rel="alternate" hreflang="${l}" href="${base + url}">`)
      .join("\n");
  const logo = `<a class="brand" href="${path}"><img src="/openmimi.svg" width="166" height="32" alt="openmimi"></a>`;
  const language = (routes) =>
    `<details class="language"><summary>${icon("global")}${label}${icon("alt-arrow-down")}</summary><div>${locales.map(([l, name], j) => `<a lang="${l}" hreflang="${l}" href="${routes[j]}" ${i === j ? 'aria-current="page"' : ""}>${name}</a>`).join("")}</div></details>`;
  const homeRoutes = locales.map((l) => l[2]);
  const header = (routes, home) => `<header>${logo}${home ? `<nav>${nav}</nav>` : ""}
  ${language(routes)}<a class="git" href="${git}">GitHub ${arrow}</a>
  ${home ? `<details class="mobile"><summary aria-label="${t("Menu", "メニュー", "菜单")}">${icon("hamburger-menu")}</summary><div>${nav}<a href="${git}">GitHub ${arrow}</a></div></details>` : ""}</header>`;
  const footer = `<footer class="wrap">${logo}<a href="${git}">GitHub</a><a href="${git}/blob/main/LICENSE">MIT</a>
  <a href="/privacy${suffix}">${t("Extension privacy", "拡張機能のプライバシー", "扩展程序隐私政策")}</a>
  <a href="/privacy-calendar${suffix}">${t("Calendar privacy", "カレンダーのプライバシー", "日历隐私政策")}</a><a href="/credits.txt">${t("Credits", "クレジット", "鸣谢")}</a></footer>`;
  const head = (page, routes, name, desc) => `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${name}</title>
<meta name="description" content="${desc}">
<link rel="canonical" href="${base + page}">
${altLinks(routes)}
<link rel="icon" href="/icon.svg?v=2" type="image/svg+xml">
<link rel="preload" href="/figtree.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/style.css">
<script defer src="/site.js"></script>`;
  const shot = (name, w, h, alt) =>
    `<img loading="lazy" width="${w}" height="${h}" src="/img/${i === 1 ? "ja" : "en"}/${name}.webp" alt="${alt}">`;
  const guide = (hash, text) => `<a class="link" href="${git}#${hash}">${text} ${arrow}</a>`;
  const rows = (group, list) =>
    list
      .map(
        ([a, b], j) =>
          `<details name="${group}"${!j ? " open" : ""}><summary>${a}</summary><div class="fold"><div>${b}</div></div></details>`,
      )
      .join("\n");
  const sample = t("Sample meeting", "会議サンプル", "会议示例");
  const lines = [
    [
      "Sam",
      "08:31",
      t(
        "Are we still launching on Thursday?",
        "木曜日にリリースする予定で合っていますか？",
        "我们还是周四发布吗？",
      ),
    ],
    [
      "Aki",
      "08:42",
      t("Let’s move the launch to Friday.", "リリースは金曜日にしましょう。", "我们把发布日期改到周五吧。"),
    ],
    [
      "Sam",
      "09:06",
      t("I’ll update the launch email today.", "今日中に告知メールを修正します。", "我今天会更新发布邮件。"),
    ],
    [
      "Aki",
      "09:18",
      t("I’ll let the support team know.", "サポートチームには私から伝えます。", "我来通知客服团队。"),
    ],
  ];
  const notes = [
    t("Launch moves to Friday", "リリースは金曜日に変更", "改到周五发布"),
    t("Sam will update the email today", "Sam が今日中にメールを修正", "Sam 今天更新邮件"),
    t("Aki will notify support", "Aki がサポートチームに連絡", "Aki 通知客服团队"),
  ];
  const intro = t(
    "Every meeting,<br><em>remembered.</em>",
    "会議の記憶を、<br><em>いつでも。</em>",
    "每一次会议，<br><em>都记得。</em>",
  );
  const cta = `<a class="button" href="#deploy">${setup}${icon("arrow-right")}</a>`;
  const html = `${head(path, homeRoutes, title, description)}
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta property="og:url" content="${base + path}">
<meta property="og:image" content="${base}/img/${path.slice(1) || "en"}/og.png">
<meta name="twitter:card" content="summary_large_image">
</head>
<body>
<main>
<section class="hero">
<div class="landscape"><img class="scene" src="/img/meadow.webp" width="1672" height="941" fetchpriority="high" alt=""></div>
${header(homeRoutes, true)}
<div class="intro"><h1><span>${intro.replace("<br>", "</span><br>")}</h1>
<p>${t("Open-source transcription and AI notes.<br>Record, search and share meetings in your own Cloudflare account.", "オープンソースの文字起こしと AI 議事録。<br>Cloudflare で録音、検索、共有。", "开源会议转写与 AI 纪要。<br>用自己的 Cloudflare 账户录制和分享。")}</p>
<div class="actions">${cta}<a class="button ghost" href="#proof">${mark}${t("Try the demo", "デモを見る", "体验演示")}</a></div></div>
<div class="player">
<button hidden class="speak" data-play="${t("Read sample aloud", "サンプルを読み上げる", "朗读示例")}" data-stop="${t("Stop", "停止", "停止")}" aria-pressed="false">${icon("play", "bold")}${icon("pause", "bold")}</button>
<div class="clip"><div><b>${t("Launch sync", "リリース会議", "发布会议")}</b><small>${sample}</small></div>
<div class="wave" aria-hidden="true">${Array.from({ length: 78 }, (_, n) => `<i style="height:${Math.round(12 + 86 * Math.abs(Math.sin(n * 0.183) * Math.cos(n * 2.31)))}%"></i>`).join("")}</div>
<span class="said">${lines[1][2]}</span></div>
<a href="#proof" aria-label="${demo}">${icon("document-text")}</a>
</div></section>
<section class="wrap block" id="proof">
<div class="center"><h2>${t("What did we decide?", "何が決まった？", "上次开会定了什么？")}</h2>
<p>${t("Select a note to see who said it and when.", "議事録の項目を選ぶと、誰がいつ発言したかを確認できます。", "点击纪要，看看是谁在什么时候说的。")}</p></div>
<div class="proof"><svg class="connector" aria-hidden="true"><path pathLength="1"/><circle r="4"/></svg><div><h3>${t("Meeting notes", "議事録", "会议纪要")}</h3>
${notes.map((note, n) => `<a class="cite" href="#line-${n + 1}"><time>${lines[n + 1][1]}</time>${note}</a>`).join("")}
</div><div><h3>${t("Transcript", "文字起こし", "转写原文")}</h3>
${lines.map(([speaker, time, text], n) => `<div class="line" id="line-${n}"><b>${speaker}</b><time>${time}</time><div>${text}</div></div>`).join("")}</div></div>
</section>
<section class="sky" id="features"><div class="wrap block">
<div class="center"><h2>${t("Two languages. One conversation.", "日本語も英語も、ひとつの会話に。", "两种语言，一场对话。")}</h2>
<p>${t("Switch between English and Japanese as you speak. Keep both in the transcript and translate it into any of 18 languages.", "英語と日本語が混ざる会議も、発言をそのまま記録。文字起こしは18言語に翻訳できます。", "会议中可以交替使用日语和英语。保留双语原文，还能翻译成 18 种语言。下图为英文界面，应用也提供日文界面。")}</p></div>
<a class="screen" href="/img/${i === 1 ? "ja" : "en"}/meeting.webp">${shot("meeting", 2040, 1290, t("Enlarge the meeting transcript and linked notes", "文字起こしと議事録を拡大", "放大查看转写和纪要"))}</a>
<div class="pair"><div><h3>${t("Make the transcript yours", "発言を正確に", "校对转写")}</h3><p>${t("Rename speakers, merge lines and correct a name everywhere with find and replace.", "話者の名前を変更し、発言を結合できます。検索と置換で、表記もまとめて修正できます。", "更改发言人姓名，合并发言，或用查找替换一次修正所有人名。")}</p></div>
<div><h3>${t("Write once, share in context", "相手に合わせた議事録", "按需生成纪要")}</h3><p>${t("Choose a template, save minutes in several languages or see the discussion as a mind map.", "テンプレートを選び、複数の言語で議事録を保存。マインドマップでも確認できます。", "选择模板，保存多种语言的纪要，或用思维导图回顾讨论。")}</p></div></div></div></section>
<section class="wrap block split" id="integrations">
<div><h2>${t("Record from anywhere.", "会議を記録する。", "把会议录下来。")}</h2>
<div class="rows">${rows("integrations", [
    [
      t("In the room or on screen", "対面でもオンラインでも", "现场或线上录制"),
      t(
        "Record your microphone, a tab, your screen or your camera. Install the app from your browser on a phone or computer. Ask everyone before recording.",
        "マイク、タブ、画面、カメラを使って記録できます。スマートフォンやパソコンのブラウザからアプリをインストールできます。録音前に参加者の同意を得てください。",
        "录制麦克风、标签页、屏幕或摄像头。可从手机或电脑浏览器安装应用。录制前请征得所有参与者的同意。",
      ),
    ],
    [
      t("Files and voice recorders", "ファイルと録音機器", "文件和录音设备"),
      t(
        "Upload files up to 4 GB or paste a file link. YouTube and TikTok links require ElevenLabs. Check which recorder connections support your device.",
        "最大 4 GB のファイルやリンクを取り込めます。YouTube と TikTok のリンクには ElevenLabs が必要です。機種別の接続方法をご確認ください。",
        "上传最大 4 GB 的文件或粘贴文件链接。YouTube 和 TikTok 链接需要 ElevenLabs。请查看设备支持列表。",
      ) + `<a class="link" href="#recorders">${t("Supported recorders", "対応機器", "支持的设备")}</a>`,
    ],
    [
      t("Chrome extension", "Chrome 拡張機能", "Chrome 扩展程序"),
      t(
        "Install the extension manually to capture tab audio and your microphone while you work in other tabs.",
        "拡張機能を手動でインストールすると、別のタブで作業しながら会議の音声とマイクを録音できます。",
        "手动安装扩展程序。切换到其他标签页时也能继续录制会议和麦克风音频。",
      ) + guide("chrome-extension", setup),
    ],
    [
      "Google Calendar & Outlook",
      t(
        "With Cloudflare Access, connect a calendar to join, record and revisit calls from each event.",
        "Cloudflare Access でカレンダーと連携すると、予定から会議に参加し、録音や再生ができます。",
        "使用 Cloudflare Access 连接日历，从日程中加入会议、录制和回放。",
      ) + guide("calendars", setup),
    ],
    [
      "Google Meet & Discord",
      t(
        "Host a Docker runner to record Google Meet or a Discord voice channel. The runner can join Meet as a guest or with a dedicated Google account. Discord audio is experimental. Use a trusted host. Its operator can hear the call.",
        "Docker でランナーを運用し、Google Meet または Discord の音声を録音します。Meet にはゲストまたは専用の Google アカウントで参加できます。Discord の録音は試験段階です。管理者が音声を聞けるため、信頼できるホストを使用してください。",
        "使用自托管的 Docker 运行器录制 Google Meet 会议或 Discord 语音频道。运行器可作为访客或使用专用 Google 账号加入 Meet。Discord 录音仍在试验中。主机管理员可以听到通话，请使用可信主机。",
      ) + guide("meeting-runners", setup),
    ],
  ])}</div></div>
<div class="phone art">${shot("phone", 780, 1600, t("OpenMimi on a phone", "スマートフォンの画面", "手机界面"))}</div>
</section>
<section class="wrap block split recorders" id="recorders">
<figure><img src="/img/recorders.webp" width="1254" height="1254" loading="lazy" alt="${t("Illustration of portable recorders and a memory card", "携帯レコーダーとメモリーカードのイメージ", "便携录音设备和存储卡示意图")}"></figure>
<div><h2>${t("Many recorders.<br>One library.", "録音機器が違っても、<br>検索は一度で。", "多台设备，<br>一个录音库。")}</h2>
<p>${t("Give each recorder its own folder. Search every conversation from one place.", "録音機器ごとにフォルダーを分けて、すべての会話をまとめて検索できます。", "每台设备单独归档，所有对话一次搜索。")}</p>
<div class="rows">${rows("recorders", [
    [
      icon("microphone") + t("Plaud, Omi & Pocket", "Plaud、Omi、Pocket", "Plaud、Omi 和 Pocket"),
      t(
        "Import existing transcripts without paying for a second transcription. Sign in with Plaud to sync recordings and notes.",
        "文字起こし済みのテキストを取り込めば、再度の文字起こし料金はかかりません。Plaud にサインインすると、録音とメモを同期できます。",
        "直接导入已有的转写文本，省去重复转写的费用。登录 Plaud 即可同步录音和笔记。",
      ),
    ],
    [
      icon("sd-card") + t("USB recorders & SD cards", "USB レコーダー・SD カード", "USB 录音笔和 SD 卡"),
      t(
        "Choose MP3 or PCM WAV files from a folder, or connect a reSpeaker Clip via USB.",
        "MP3 や PCM WAV を選んで取り込みます。reSpeaker Clip は USB で接続できます。",
        "从文件夹选取 MP3 或 PCM WAV 文件，也可通过 USB 连接 reSpeaker Clip。",
      ),
    ],
    [
      icon("headphones-round") + "Nothing Ear (note) · OneMira C1",
      t(
        "Connect Nothing Ear (note) through Essential MCP. Import OneMira C1 notes as Markdown or via MCP.",
        "Nothing Ear (note) は Essential MCP で接続。OneMira C1 のノートは Markdown または MCP で取り込めます。",
        "通过 Essential MCP 连接 Nothing Ear (note)。OneMira C1 笔记支持 Markdown 和 MCP 导入。",
      ),
    ],
    [
      icon("test-tube") + t("Comu & HiDock previews", "Comu・HiDock（試験提供）", "Comu 和 HiDock 预览版"),
      t(
        "Preview Comu transcripts and summaries. HiDock has an experimental, unofficial USB importer.",
        "Comu は文字起こしと要約の取り込みに対応。HiDock の USB 取り込みは非公式の試験機能です。",
        "试用 Comu 转写和摘要导入。HiDock 的 USB 导入为非官方实验功能。",
      ),
    ],
  ])}</div>
<a class="link" href="${git}/blob/main/docs/voice-recorder-adapters.md#support-matrix">${t("Find your recorder", "対応機器を確認", "查看支持的设备")} ${arrow}</a>
</div></section>
<section class="night"><div class="wrap block split">
<div><h2>${t("Ask your meetings.", "会議に聞いてみる。", "向会议记录提问。")}</h2>
<p>${t("Was it Thursday or Friday? Ask AI searches one meeting or your entire library. Follow the citations to check the answer.", "木曜と金曜、結局どっち？ AI に質問すると、会議を指定して、またはすべての会議から回答を探せます。引用から発言を確認できます。", "到底是周四还是周五？让 AI 从一场或所有会议中查找答案，点击引用即可核对原文。")}</p>
<a class="link" href="#proof">${t("Check the decision", "決定事項を確認", "核对决定")}${icon("arrow-right")}</a>
</div>${shot("ask", 1012, 640, t("Ask AI with transcript citations", "発言を引用した AI の回答", "带原文引用的 AI 回答"))}
</div></section>
<section class="wrap block split share">
<div><h2>${t("Choose who gets the link.", "共有する相手を選ぶ。", "由你选择分享对象。")}</h2>
<p>${t("Give teammates access to a recording or folder with Cloudflare Access. For guests, create a public link and set a password and expiry date.", "Cloudflare Access で録音やフォルダーをチームに共有。社外向けの公開リンクにはパスワードと有効期限を設定できます。", "通过 Cloudflare Access 共享录音或文件夹。为访客创建公开链接，设置密码和到期日。")}</p>
<p>${t("Review video with translated captions. Add bookmarks, comments and files, or export Markdown, plain text and subtitles.", "翻訳字幕で動画を再生。ブックマーク、コメント、ファイルを追加し、Markdown、テキスト、字幕を書き出せます。", "播放带翻译字幕的视频，添加书签、评论和附件，或导出 Markdown、纯文本和字幕。")}</p></div>
<div class="art">${shot("share", 1022, 1164, t("Sharing controls", "共有設定", "分享设置"))}</div></section>
<section class="wrap block rules">
<div class="center"><h2>${t("A place for every recording.", "録音を自動で整理。", "录音自动归档。")}</h2>
<p>${t("Keep projects and folders separate. Set rules to sort, translate or remove old recordings. Search titles and transcripts with ⌘ K.", "プロジェクトとフォルダーで分類。ルールで振り分け、翻訳、古い録音の削除を自動化します。⌘ K でタイトルと発言を検索できます。", "按项目和文件夹分类，设置规则自动整理、翻译或删除旧录音。按 ⌘ K 搜索标题和转写内容。")}</p></div>
${shot("rules", 1720, 587, t("Automatic rules", "自動化ルール", "自动化规则"))}</section>
${pricing(t)}
<section class="sky" id="deploy"><div class="wrap block split">
<div><h2>${t("Your account.<br>Your meetings.", "自分の環境で<br>運用する。", "自己的账户，<br>自己的会议。")}</h2>
<p>${t("OpenMimi is open source under the MIT license. You need Cloudflare Workers Paid. Storage, compute and AI usage can incur charges.", "OpenMimi は MIT ライセンスのオープンソースです。Cloudflare Workers の有料プランが必要です。保存、処理、AI の使用量に応じて料金が発生します。", "OpenMimi 采用 MIT 开源许可。需要 Cloudflare Workers 付费套餐。存储、计算和 AI 用量可能产生费用。")}</p>
<a class="button" href="${deploy}">${deployLabel}${arrow}</a></div>
<div class="steps">${[
    [
      t("Deploy the app", "デプロイ", "部署应用"),
      t(
        "Copy the repository through Cloudflare, set a sign-in password and deploy.",
        "Cloudflare でリポジトリをコピーし、パスワードを設定してデプロイします。",
        "通过 Cloudflare 复制仓库，设置登录密码并部署。",
      ),
    ],
    [
      t("Record a test", "録音テスト", "试录一段"),
      t(
        "Sign in at the new address. Record a voice note and check the minutes. Workers AI works without external keys.",
        "新しい URL でログインし、短い録音で議事録を確認します。Workers AI なら外部キーは不要です。",
        "登录新地址，录一段语音并检查纪要。Workers AI 无需外部密钥。",
      ),
    ],
    [
      t("Check your data flow", "データの流れを確認", "查看数据流向"),
      t(
        "Recordings go to R2 and transcripts to D1. Optional providers receive audio or text when you use their services.",
        "録音は R2 に、文字起こしは D1 に保存します。外部サービスを使用すると、音声やテキストをそのサービスに送信します。",
        "录音存入 R2，转写存入 D1。使用可选外部服务时，相应服务会收到音频或文本。",
      ),
    ],
  ]
    .map(([a, b]) => `<h3>${a}</h3><p>${b}</p>`)
    .join("")}
${guide("deploy-to-cloudflare", t("Read the setup guide", "設定ガイド", "部署指南"))} ${guide("what-leaves-your-account", t("Data flow", "送信先一覧", "数据流向"))}</div>
</div></section>
<section class="wrap block faq" id="faq"><h2>${t("Questions, answered.", "よくある質問", "常见问题")}</h2><div class="rows">${rows(
    "faq",
    [
      [
        t("Which languages can I use?", "対応言語は？", "支持哪些语言？"),
        t(
          "The app interface is in English and Japanese. You can translate transcripts into 18 languages. This website is also available in Simplified Chinese.",
          "アプリの画面は日本語と英語です。文字起こしは18言語に翻訳できます。このサイトは簡体字中国語にも対応しています。",
          "应用界面支持英语和日语。转写文本可以翻译成 18 种语言。官网也提供简体中文。",
        ),
      ],
      [
        t("When do I need an API key?", "API キーは必要ですか？", "什么时候需要 API 密钥？"),
        t(
          "ElevenLabs is required for live transcription, custom vocabulary and YouTube or TikTok imports. For AI notes, you can use Workers AI or connect OpenAI or a server that supports the OpenAI Responses or Chat Completions API.",
          "リアルタイム文字起こし、単語登録、YouTube と TikTok の取り込みには ElevenLabs が必要です。議事録には Workers AI、OpenAI、または Responses API または Chat Completions API に対応したサーバーを利用できます。",
          "实时转写、自定义词汇和导入 YouTube 或 TikTok 需要 ElevenLabs。纪要可使用 Workers AI、OpenAI 或兼容 Responses API 或 Chat Completions API 的服务。",
        ),
      ],
      [
        t("Can my team share a password?", "パスワードは共有できますか？", "团队可以共用密码吗？"),
        t(
          "Yes, but everyone with the password can edit and delete everything. Use Cloudflare Access for individual accounts and permissions.",
          "はい。ただし全員がすべてのデータを編集、削除できます。個別の権限設定には Cloudflare Access を使用してください。",
          "可以，但持有密码的人能编辑和删除所有内容。如需个人账户和权限，请使用 Cloudflare Access。",
        ) + guide("who-can-sign-in", t("Sign-in options", "ログイン方法", "登录方式")),
      ],
      [
        t("Can I record without a bot?", "ボットなしでも録音できますか？", "可以不用机器人录制吗？"),
        t(
          "Yes. Keep the meeting open in a browser tab and capture its audio. Get permission from all participants first.",
          "はい。会議のタブを開いたまま音声を録音できます。事前に全員の同意を得てください。",
          "可以。保持会议标签页打开并录制其音频。请先征得所有参与者的同意。",
        ),
      ],
    ],
  )}</div></section>
<section class="closing"><h2>${t("Ready for your next meeting?", "次の会議は、OpenMimi で。", "下一场会议，用 OpenMimi。")}</h2>${cta}</section>
</main>${footer}</body></html>`;
  save(path, html);
  for (const name of ["privacy", "privacy-calendar"]) {
    const routes = ["", "-ja", "-zh"].map((s) => "/" + name + s);
    const policy = readFileSync("src/" + name + suffix + ".html", "utf8");
    const heading = policy.match(/<h1>(.*?)<\/h1>/)[1];
    save(
      routes[i],
      head(routes[i], routes, heading + " | OpenMimi", heading) +
        '</head><body class="policy">' +
        header(routes, false) +
        policy +
        footer +
        "</body></html>",
    );
  }
}
writeFileSync(
  "public/sitemap.xml",
  '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    urls.map((url) => "  <url><loc>" + url + "</loc></url>").join("\n") +
    "\n</urlset>\n",
);
for (const [pkg, file, name] of [
  ["@fontsource-variable/figtree", "figtree-latin-wght-normal", "figtree"],
  ["@fontsource/instrument-serif", "instrument-serif-latin-400-italic", "instrument"],
]) {
  copyFileSync("node_modules/" + pkg + "/files/" + file + ".woff2", "public/" + name + ".woff2");
  copyFileSync("node_modules/" + pkg + "/LICENSE", "public/" + name + "-license.txt");
}
await build({
  entryPoints: ["src/site.js"],
  external: ["/woolly.js"],
  bundle: true,
  minify: true,
  outfile: "public/site.js",
});
await build({
  entryPoints: ["src/woolly.ts"],
  bundle: true,
  loader: { ".css": "text" },
  minify: true,
  format: "esm",
  outfile: "public/woolly.js",
});
