// Rates checked 2026-12-26. Sources are linked in the rendered section.
// ElevenAPI publishes different estimates in its FAQ and table. Show both.
export function pricing(t) {
  const cf = "https://developers.cloudflare.com";
  const hour = t("hours", "時間", "小时");
  const archive = (video) => {
    // Target bitrates in src/recorder.ts. R2 rounds monthly usage up to whole GB.
    const gbPerHour = ((64000 + (video ? 1500000 : 0)) * 3600) / 8 / 1e9;
    const capacity = Math.floor(10 / gbPerHour);
    const gb = gbPerHour * 500;
    const extra = Math.ceil(gb) - 10;
    const price = (rate) =>
      "$" + (extra * rate).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const current = price(0.015);
    return `<div class="capacity ${video ? "video" : "audio"}">
    <strong>≈ ${capacity} <span>${hour}</span></strong>
    <p>${t("in 10 GB of free R2 storage", "R2 の無料枠 10 GB に保存可能", "存入 R2 的 10 GB 免费空间")}</p>
    <div class="scale" aria-hidden="true" style="--share:${capacity / 5}%"><i></i></div>
    <div class="scale-labels"><span>0</span><span>500 ${hour}</span></div>
    <div class="archive-total"><span>${t("Store 500 hours", "500 時間の保存料", "存储 500 小时")}</span><b>${current}${t("/month", "／月", "/月")}</b></div></div>`;
  };
  return `<section class="wrap block pricing" id="pricing">
<div class="center"><h2>${t("One workspace. No per-seat fees.", "何人で使っても、人数課金なし。", "团队一起用，不按人数收费。")}</h2>
<p>${t("Cloudflare hosting starts at <b>$5&nbsp;a&nbsp;month</b>.", "Cloudflare の運用費は<b>月額 5 米ドル</b>から。", "Cloudflare 托管费用<b>每月 5 美元起</b>。")}</p></div>
<div class="rates">
<div class="providers">
<h3>${t("Free transcription", "文字起こしの無料枠", "免费转写额度")}</h3>
<div><h4>ElevenLabs Scribe v3 <span>${t("Recommended", "おすすめ", "推荐")}</span></h4>
<strong>${t("4½–5 hours a month", "月に約 4.5～5 時間", "每月约 4.5 至 5 小时")}</strong>
<p>${t("10,000 free credits cover 9–10 half-hour meetings.", "30 分の会議なら月 10,000 クレジットで約 9～10 回。", "10,000 积分可转写约 9 至 10 场半小时会议。")}</p>
<small>${t("Paid rate · $0.20/hour", "通常料金 · 1 時間 $0.20", "标准费率 · 每小时 $0.20")}</small></div>
<div><h4>Cloudflare Workers AI · Nova-3</h4>
<strong>${t("21 minutes a day", "1 日約 21 分", "每天约 21 分钟")}</strong>
<p>${t("About 10½ hours over 30 days of daily use. AI notes share the daily allowance.", "30 日で約 10.5 時間。AI 議事録も同じ無料枠を使います。", "30 天约 10.5 小时。AI 纪要共用每日额度。")}</p>
<small>${t("Extra audio · $0.31/hour", "超過分 · 1 時間約 $0.31", "超出额度后 · 每小时约 $0.31")}</small></div>
</div>
<div class="archive">
<h3>${t("Recording storage", "録音・録画の保存", "录音录像存储")}</h3>
<fieldset><legend>${t("Recording format", "記録形式", "录制格式")}</legend>
<input type="radio" id="audio" name="format" checked><label for="audio">${t("Audio only", "音声のみ", "纯音频")}</label>
<input type="radio" id="video" name="format"><label for="video">${t("With video", "動画あり", "含视频")}</label>
${archive(false)}${archive(true)}</fieldset>
</div></div>
<details class="assumptions"><summary>${t("How we calculated costs", "料金の計算方法", "费用如何计算")}</summary>
<dl>
<dt>Cloudflare Workers Paid</dt><dd>${t("Required for hosting. The free plan allows only 10 ms of CPU time per workflow step.", "運用には有料プランが必要です。無料プランの CPU 時間は 1 ステップあたり 10 ミリ秒です。", "部署需要付费套餐。免费套餐每个工作流步骤只有 10 毫秒 CPU 时间。")}</dd>
<dt>ElevenLabs</dt><dd>${t("All 10,000 monthly credits go to recorded audio. The API FAQ lists 4½ hours and the plan table lists 5. Live transcription costs $0.22/hour. Custom vocabulary adds $0.05/hour.", "月 10,000 クレジットをすべて録音後の文字起こしに使う場合、API の FAQ では 4.5 時間、料金表では 5 時間です。リアルタイムは 1 時間 $0.22。登録単語の使用は 1 時間につき $0.05 加算されます。", "每月 10,000 积分全部用于录后转写。API 常见问题列出 4.5 小时，套餐表列出 5 小时。实时转写每小时 $0.22，自定义词汇每小时另加 $0.05。")}</dd>
<dt>Nova-3</dt><dd>${t("10,000 neurons per day at 472.73 per minute. Unused minutes expire daily.", "1 日 10,000 ニューロン、1 分あたり 472.73 ニューロン。翌日への繰り越しはできません。", "每天 10,000 个神经元，每分钟消耗 472.73 个。当天未用完的额度不能结转。")}</dd>
<dt>R2 Standard</dt><dd>${t("Audio at 64 kbps or video with sound at 1.564 Mbps. R2 averages daily peaks and rounds up to whole GB. File sizes vary.", "音声は 64 kbps、音声付き動画は 1.564 Mbps で試算。日ごとの最大容量の平均を GB 単位で切り上げます。実際の容量はファイルによって異なります。", "音频按 64 kbps、含声音的视频按 1.564 Mbps 估算。每日峰值取平均后向上取整至 GB。实际文件大小会有差异。")}</dd>
<dt>${t("Storage rates", "保存料金", "存储费率")}</dt><dd>${t("$0.015 per GB-month above 10 GB. The rate rises to $0.0185 on January 1, 2027 for new subscriptions and March 15 for existing ones.", "10 GB を超える分は月額 $0.015/GB。新規契約は 2027 年 1 月 1 日、既存契約は同年 3 月 15 日から $0.0185/GB です。", "超过 10 GB 的部分每 GB 每月 $0.015。新订阅自 2027 年 1 月 1 日、已有订阅自 3 月 15 日起调至 $0.0185。")}</dd>
</dl>
<p>${t("USD estimates, December 2026. Each example assumes the full allowance is available. Other usage may cost extra.", "2026 年 12 月時点の米ドルでの試算です。各無料枠を全額使える場合の目安で、他の利用分は別途料金がかかることがあります。", "按 2026 年 12 月美元费率及完整免费额度估算。其他用量可能另收费。")}</p>
<div><a href="https://elevenlabs.io/pricing">ElevenLabs Free</a><a href="https://elevenlabs.io/pricing/api">ElevenAPI</a><a href="${cf}/workers-ai/platform/pricing/">Workers AI</a><a href="${cf}/workers-ai/models/nova-3/">Nova-3</a><a href="${cf}/r2/pricing/">R2</a><a href="${cf}/workers/platform/pricing/">Workers</a><a href="${cf}/workflows/reference/limits/">Workflows</a></div></details>
</section>`;
}
