/** What one section of the minutes is called, and what the AI should put in it. */
export type TemplateSection = { heading: string; ask: string };
export type CustomTemplate = {
  id: string;
  name: string;
  sections: TemplateSection[];
  ownerId: string | null;
  shared: boolean;
  createdAt: number;
};

type Two = readonly [en: string, ja: string];
export type BuiltIn = {
  id: string;
  group: GroupId;
  name: Two;
  sections: readonly { heading: Two; ask: Two }[];
};
export type GroupId = keyof typeof GROUPS;
export const GROUPS = {
  basic: {
    name: ["Basic", "基本"],
    hint: ["Formats that suit most meetings.", "多くの会議に使える基本の形式です。"],
  },
  sales: {
    name: ["Sales", "営業"],
    hint: ["For calls with customers and sales team meetings.", "商談や営業チームの会議に。"],
  },
  people: {
    name: ["HR & Management", "人事・マネジメント"],
    hint: ["For interviews, 1:1s and reviews.", "面接、1on1、評価面談に。"],
  },
  tech: {
    name: ["IT & Engineering", "IT・開発"],
    hint: ["For stand-ups, retrospectives and incident reviews.", "朝会、振り返り、障害レビューに。"],
  },
  consulting: {
    name: ["Consulting & Research", "コンサルティング・調査"],
    hint: ["For client work and talking to users.", "クライアントとの打ち合わせやユーザー調査に。"],
  },
  marketing: {
    name: ["Marketing", "マーケティング"],
    hint: ["For campaigns and content planning.", "施策やコンテンツの企画に。"],
  },
  learning: {
    name: ["Education & Media", "教育・メディア"],
    hint: ["For lectures, podcasts and videos.", "講義、ポッドキャスト、動画に。"],
  },
} as const satisfies Record<string, { name: Two; hint: Two }>;

const S = (en: string, ja: string, ask: string, askJa: string) => ({
  heading: [en, ja] as const,
  ask: [ask, askJa] as const,
});
const summary = S(
  "Summary",
  "概要",
  "What was discussed and concluded, in two to four sentences.",
  "話し合った内容と結論を2〜4文でまとめる。",
);
const actions = S(
  "Action items",
  "アクションアイテム",
  "Work somebody took on or was given, with the owner and due date.",
  "引き受けた作業を、担当者と期限つきで。",
);
const decisions = S("Decisions", "決定事項", "What the participants agreed on.", "参加者が合意したこと。");
const next = S(
  "Next steps",
  "次のステップ",
  "What happens next, who does it and when.",
  "次に行うこと、担当者、時期。",
);

/** `auto` is not listed here: without a template the AI chooses the sections itself. */
export const BUILT_IN: readonly BuiltIn[] = [
  {
    id: "general",
    group: "basic",
    name: ["General", "一般"],
    sections: [
      summary,
      S(
        "Topics",
        "議題",
        "Each topic, with the key points, figures and prices mentioned.",
        "議題ごとの要点。数字や金額も含める。",
      ),
      decisions,
      actions,
    ],
  },
  {
    id: "team",
    group: "basic",
    name: ["Team meeting", "チーム会議"],
    sections: [
      S("Topics", "議題", "The topics discussed.", "話し合った議題。"),
      S(
        "Progress",
        "進捗",
        "The state of ongoing work, with numbers where given.",
        "進行中の作業の状況。数字があれば含める。",
      ),
      S("Issues", "課題", "Problems and blockers that came up.", "挙がった問題と障害。"),
      decisions,
      actions,
    ],
  },
  {
    id: "interview",
    group: "basic",
    name: ["Interview", "インタビュー"],
    sections: [
      summary,
      S(
        "Questions and answers",
        "質疑応答",
        "Each question with a short version of the answer.",
        "質問ごとに回答を短くまとめる。",
      ),
      S(
        "Notable quotes",
        "印象的な発言",
        "Striking statements, word for word.",
        "印象的な発言を原文のまま。",
      ),
      actions,
    ],
  },
  {
    id: "brainstorm",
    group: "basic",
    name: ["Brainstorming", "ブレインストーミング"],
    sections: [
      S("Objective", "目的", "The purpose of the session.", "セッションの目的。"),
      S(
        "Ideas",
        "アイデア",
        "All ideas, with who proposed them when it is clear.",
        "出たアイデアをすべて。提案者がわかれば添える。",
      ),
      S("Favorites", "有力な案", "The ideas people liked most, and why.", "支持された案とその理由。"),
      actions,
    ],
  },
  {
    id: "discovery",
    group: "sales",
    name: ["Discovery call", "初回商談"],
    sections: [
      S("Customer", "お客様", "Company, people and their roles.", "会社、参加者、役割。"),
      S(
        "Needs and pain points",
        "課題とニーズ",
        "What the customer struggles with and wants.",
        "お客様が困っていること、求めていること。",
      ),
      S(
        "Budget and timing",
        "予算と時期",
        "Budget, deadline and how they decide.",
        "予算、期限、決裁の流れ。",
      ),
      S(
        "Objections",
        "懸念点",
        "Doubts the customer raised and how they were answered.",
        "お客様の懸念と、それに対する回答。",
      ),
      next,
    ],
  },
  {
    id: "client",
    group: "sales",
    name: ["Client meeting", "顧客との会議"],
    sections: [
      summary,
      S(
        "Requests from the client",
        "お客様からの要望",
        "What the client asked for.",
        "お客様から依頼されたこと。",
      ),
      S("Our answers", "こちらの回答", "What we promised or explained.", "約束したこと、説明したこと。"),
      S("Open questions", "未解決の事項", "What still needs an answer.", "まだ答えが必要なこと。"),
      actions,
    ],
  },
  {
    id: "pipeline",
    group: "sales",
    name: ["Sales team meeting", "営業会議"],
    sections: [
      S("Results", "実績", "Figures against targets.", "目標に対する数字。"),
      S("Deals", "案件", "Each deal discussed, with its state and next step.", "案件ごとの状況と次の一手。"),
      S("Risks", "リスク", "Deals or targets in danger.", "危うい案件や目標。"),
      actions,
    ],
  },
  {
    id: "hiring",
    group: "people",
    name: ["Job interview", "採用面接"],
    sections: [
      S(
        "Candidate background",
        "候補者の経歴",
        "Experience, education and current work.",
        "経験、学歴、現在の仕事。",
      ),
      S(
        "Skills and examples",
        "スキルと実例",
        "Skills shown, with the examples the candidate gave.",
        "候補者が挙げた実例とスキル。",
      ),
      S("Motivation", "志望動機", "Why they want this job.", "志望の理由。"),
      S(
        "Candidate’s questions",
        "候補者からの質問",
        "What they asked and what was answered.",
        "質問とその回答。",
      ),
      S("Conditions", "条件", "Salary, start date and other terms mentioned.", "給与、入社時期などの条件。"),
      next,
    ],
  },
  {
    id: "one-on-one",
    group: "people",
    name: ["1:1 meeting", "1on1"],
    sections: [
      S("How things are going", "近況", "Wellbeing, workload and mood.", "体調、仕事量、気持ち。"),
      S("Progress", "進捗", "Work since the last meeting.", "前回からの仕事の進み具合。"),
      S(
        "Challenges and support",
        "困りごとと支援",
        "What is difficult and what help was offered.",
        "困っていることと、提案された支援。",
      ),
      S("Growth", "成長", "Goals, feedback and learning.", "目標、フィードバック、学び。"),
      actions,
    ],
  },
  {
    id: "review",
    group: "people",
    name: ["Performance review", "評価面談"],
    sections: [
      S("Achievements", "成果", "Results and what went well.", "成果とうまくいったこと。"),
      S(
        "Areas to improve",
        "改善点",
        "Where improvement is expected, with examples.",
        "改善が期待される点と具体例。",
      ),
      S("Goals", "目標", "Goals for the next period.", "次の期間の目標。"),
      S(
        "Agreed rating or terms",
        "評価・条件",
        "Any rating, pay or role change stated.",
        "伝えられた評価、給与、役割の変更。",
      ),
      actions,
    ],
  },
  {
    id: "standup",
    group: "tech",
    name: ["Stand-up", "朝会"],
    sections: [
      S(
        "By person",
        "担当者別",
        "For each person: what they did, what is next, what blocks them.",
        "人ごとに、やったこと、次にやること、障害。",
      ),
      S(
        "Blockers",
        "障害",
        "Everything that blocks work, with who can help.",
        "作業を止めているものと、助けられる人。",
      ),
      actions,
    ],
  },
  {
    id: "retro",
    group: "tech",
    name: ["Retrospective", "振り返り"],
    sections: [
      S("What went well", "良かったこと", "Things to keep.", "続けたいこと。"),
      S(
        "What did not go well",
        "うまくいかなかったこと",
        "Problems, with causes when discussed.",
        "問題点。話に出た原因も含める。",
      ),
      S("What to try", "試すこと", "Changes for next time.", "次に試す改善。"),
      actions,
    ],
  },
  {
    id: "requirements",
    group: "tech",
    name: ["Requirements meeting", "要件定義"],
    sections: [
      S("Background", "背景", "Why this is being built.", "開発の背景。"),
      S(
        "Requirements",
        "要件",
        "Each requirement stated, with priority when given.",
        "挙げられた要件。優先度があれば添える。",
      ),
      S("Out of scope", "対象外", "What was ruled out.", "対象外としたこと。"),
      S(
        "Open questions",
        "未決事項",
        "What still has to be decided, and by whom.",
        "まだ決まっていないことと、決める人。",
      ),
      decisions,
      actions,
    ],
  },
  {
    id: "incident",
    group: "tech",
    name: ["Incident review", "障害レビュー"],
    sections: [
      S(
        "What happened",
        "発生した事象",
        "The incident and its effect on users.",
        "事象と、ユーザーへの影響。",
      ),
      S("Timeline", "経過", "Events in order, with times.", "時刻つきの時系列。"),
      S("Cause", "原因", "The cause found, or the leading theory.", "判明した原因、または有力な仮説。"),
      S("Prevention", "再発防止策", "Measures against a repeat.", "再発を防ぐための対策。"),
      actions,
    ],
  },
  {
    id: "consulting",
    group: "consulting",
    name: ["Consulting meeting", "コンサルティング"],
    sections: [
      S("Current situation", "現状", "The client’s situation and goals.", "クライアントの状況と目標。"),
      S("Issues", "課題", "The problems identified.", "特定された課題。"),
      S("Recommendations", "提案", "Advice given, with reasons.", "提案した内容とその理由。"),
      S("Client’s response", "クライアントの反応", "Agreement, doubts and questions.", "賛同、懸念、質問。"),
      next,
    ],
  },
  {
    id: "research",
    group: "consulting",
    name: ["User research session", "ユーザー調査"],
    sections: [
      S(
        "Participant",
        "参加者",
        "Who they are and how they use the product.",
        "参加者の属性と製品の使い方。",
      ),
      S("Findings", "発見", "Behaviours and opinions worth noting.", "注目すべき行動や意見。"),
      S("Pain points", "不満点", "Where they struggled.", "つまずいた点。"),
      S("Quotes", "発言", "Telling statements, word for word.", "象徴的な発言を原文のまま。"),
      S(
        "Ideas for improvement",
        "改善のヒント",
        "Suggestions made or implied.",
        "提案された、または読み取れる改善案。",
      ),
    ],
  },
  {
    id: "campaign",
    group: "marketing",
    name: ["Campaign planning", "施策の企画"],
    sections: [
      S(
        "Goal and audience",
        "目的と対象",
        "What the campaign should achieve, and for whom.",
        "施策の目的と対象者。",
      ),
      S("Message and channels", "訴求と媒体", "What is said and where.", "伝える内容と使う媒体。"),
      S("Budget and schedule", "予算と日程", "Money and dates mentioned.", "話に出た金額と日付。"),
      decisions,
      actions,
    ],
  },
  {
    id: "content",
    group: "marketing",
    name: ["Content planning", "コンテンツの企画"],
    sections: [
      S("Themes", "テーマ", "Themes and ideas for content.", "コンテンツのテーマと案。"),
      S("Schedule", "日程", "What is published when.", "公開予定。"),
      S("Roles", "担当", "Who writes, designs and approves.", "執筆、デザイン、承認の担当。"),
      actions,
    ],
  },
  {
    id: "lecture",
    group: "learning",
    name: ["Lecture", "講義"],
    sections: [
      S("Overview", "概要", "The subject and the main message.", "テーマと主なメッセージ。"),
      S(
        "Key points",
        "要点",
        "The lecture in order, with definitions and examples.",
        "講義の流れに沿った要点。定義と例を含める。",
      ),
      S("Terms", "用語", "Important terms, each with a short explanation.", "重要な用語と短い説明。"),
      S(
        "Questions and answers",
        "質疑応答",
        "Questions from the audience and the answers.",
        "聴講者の質問と回答。",
      ),
      S("Homework", "課題", "Reading and assignments given.", "出された課題や参考文献。"),
    ],
  },
  {
    id: "podcast",
    group: "learning",
    name: ["Podcast", "ポッドキャスト"],
    sections: [
      S("Show notes", "番組の紹介", "An inviting description of the episode.", "エピソードの紹介文。"),
      S("Guests", "ゲスト", "Who speaks, and what they are known for.", "出演者とその紹介。"),
      S("Chapters", "チャプター", "The episode in order, one line per part.", "流れに沿って、1区切り1行で。"),
      S("Highlights", "聴きどころ", "The most interesting moments and quotes.", "印象的な場面と発言。"),
    ],
  },
  {
    id: "video",
    group: "learning",
    name: ["Video", "動画"],
    sections: [
      summary,
      S("Chapters", "チャプター", "The video in order, one line per part.", "流れに沿って、1区切り1行で。"),
      S("Takeaways", "学べること", "What a viewer should remember.", "視聴者が持ち帰れること。"),
      S(
        "Things mentioned",
        "紹介されたもの",
        "Products, people and links mentioned.",
        "紹介された製品、人物、リンク。",
      ),
    ],
  },
];
export const MAX_SECTIONS = 20;
