// Pure, deterministic core shared by CLI, n8n and MCP.
const LEVELS = ["A1","A2","B1","B2","C1","C2"];
const clean = value => String(value ?? "").normalize("NFKC").trim().replace(/\s+/gu, " ");
const lower = value => clean(value).toLowerCase();
const list = value => [...new Set(value.map(lower).filter(Boolean))].sort();

function validateProfile(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("profile must be an object");
  for (const name of ["roleKeywords", "countries", "hybridCities", "skills"]) {
    if (!Array.isArray(raw[name]) || raw[name].some(v => typeof v !== "string" || !clean(v))) throw new Error("profile." + name + " must be an array of non-empty strings");
  }
  if (!raw.roleKeywords.length || !raw.countries.length) throw new Error("profile needs roleKeywords and countries");
  if (raw.countries.some(v => !/^[A-Za-z]{2}$/.test(clean(v)))) throw new Error("profile.countries must use ISO-like two-letter codes");
  if (!LEVELS.includes(clean(raw.englishLevel).toUpperCase())) throw new Error("profile.englishLevel must be A1-C2");
  return {roleKeywords:list(raw.roleKeywords), countries:list(raw.countries), hybridCities:list(raw.hybridCities), skills:list(raw.skills), englishLevel:clean(raw.englishLevel).toUpperCase()};
}
function canonicalUrl(value) {
  const u = new URL(value);
  if (!["http:","https:"].includes(u.protocol) || u.username || u.password) throw new Error("expected http(s) URL without authentication");
  u.hash = "";
  for (const k of [...u.searchParams.keys()]) if (/^utm_/i.test(k) || ["fbclid","gclid","mc_cid","mc_eid"].includes(k.toLowerCase())) u.searchParams.delete(k);
  u.searchParams.sort();
  u.pathname = u.pathname.replace(/\/+$/, "") || "/";
  return u.toString();
}
function normalize(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("listing must be an object");
  for (const name of ["source","company","title","url"]) if (typeof raw[name] !== "string" || !clean(raw[name])) throw new Error(name + " is required");
  for (const name of ["countries","skills"]) if (raw[name] !== undefined && (!Array.isArray(raw[name]) || raw[name].some(v => typeof v !== "string" || !clean(v)))) throw new Error(name + " must be an array of non-empty strings");
  if (raw.countries?.some(v => !/^[A-Za-z]{2}$/.test(clean(v)))) throw new Error("countries must use two-letter codes");
  for (const name of ["requisitionId","city","description","mode","english","status"]) if (raw[name] !== undefined && typeof raw[name] !== "string") throw new Error(name + " must be a string");
  const mode = lower(raw.mode) || "unknown";
  const status = lower(raw.status) || "unknown";
  const english = clean(raw.english).toUpperCase() || "UNKNOWN";
  if (!["remote","hybrid","onsite","unknown"].includes(mode)) throw new Error("invalid mode");
  if (!["active","closed","unknown"].includes(status)) throw new Error("invalid status");
  if (![...LEVELS,"NOT-REQUIRED","UNKNOWN"].includes(english)) throw new Error("invalid english level");
  let url;
  try { url = canonicalUrl(raw.url); } catch { throw new Error("url is not a valid unauthenticated http(s) URL"); }
  const company = clean(raw.company), requisitionId=lower(raw.requisitionId);
  // Stable composite identity for a consistently supplied employer requisition ID,
  // otherwise canonical URL. Never fuzzy-merge names or titles across companies.
  const key = requisitionId ? JSON.stringify(["req",lower(company),requisitionId]) : JSON.stringify(["url",url]);
  return {key, source:clean(raw.source), company, title:clean(raw.title), requisitionId, url,
    countries:list(raw.countries || []), mode, city:lower(raw.city), skills:list(raw.skills || []),
    english, status, description:clean(raw.description).slice(0,4000)};
}
function containsKeyword(title, keyword) {
  const esc = keyword.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp("(^|[^a-z0-9])" + esc + "($|[^a-z0-9])", "i").test(title);
}
// Whole-word match: "api" is evidenced by "rest api", but "java" is not by "javascript" and "c" is not by "c++".
function hasSkill(listed, wanted) {
  const words = value => " " + value.split(/[\s\/,;()_-]+/).filter(Boolean).join(" ") + " ";
  return listed.some(skill => skill === wanted || words(skill).includes(words(wanted)));
}
function classify(job, profile) {
  const reject = [], unknown = [], signals = [];
  if (job.status === "closed") reject.push("listing-marked-closed");
  else if (job.status !== "active") unknown.push("status-unconfirmed");
  if (!profile.roleKeywords.some(k => containsKeyword(lower(job.title), k))) reject.push("role-not-in-scope");
  else signals.push("role-match");
  if (!job.countries.length) unknown.push("eligible-countries-unspecified");
  else if (!job.countries.some(c => profile.countries.includes(c))) reject.push("eligible-countries-outside-profile");
  else signals.push("eligible-country-match");
  if (job.mode === "unknown") unknown.push("work-mode-unspecified");
  else if (["hybrid","onsite"].includes(job.mode)) {
    if (!job.city) unknown.push("local-city-unspecified");
    else if (!profile.hybridCities.includes(job.city)) reject.push("city-outside-profile");
    else signals.push("local-city-match");
  } else signals.push("remote-mode");
  const missingSkills = profile.skills.filter(s => !hasSkill(job.skills, s));
  if (missingSkills.length) unknown.push("skills-not-evidenced:" + missingSkills.join("|"));
  else signals.push("configured-skills-match");
  if (job.english === "UNKNOWN") unknown.push("english-unspecified");
  else if (job.english !== "NOT-REQUIRED" && LEVELS.indexOf(job.english) > LEVELS.indexOf(profile.englishLevel)) reject.push("english-requirement-above-profile");
  else signals.push("english-compatible");
  const decision = reject.length ? "rejected" : unknown.length ? "review" : "fit";
  return {...job,decision,reasons:[...reject,...unknown],signals};
}
function triage(raw, profileRaw, priorKeys = []) {
  if (!Array.isArray(raw)) throw new Error("listings must be an array");
  if (raw.length > 10000) throw new Error("batch exceeds 10,000 listings");
  const profile = validateProfile(profileRaw), seen = new Set(priorKeys), rows = [];
  for (const [index, item] of raw.entries()) {
    let normalized;
    try { normalized=normalize(item); }
    catch (error) { rows.push({index,decision:"invalid",reasons:[error.message]}); continue; }
    if (seen.has(normalized.key)) { rows.push({index,key:normalized.key,company:normalized.company,title:normalized.title,url:normalized.url,source:normalized.source,decision:"duplicate",reasons:["already-seen-stable-key"]}); continue; }
    seen.add(normalized.key);
    rows.push({index,...classify(normalized,profile)});
  }
  const counts = {fit:0,review:0,rejected:0,duplicate:0,invalid:0};
  for (const row of rows) counts[row.decision]++;
  return {counts,rows,reviewQueue:rows.filter(r=>["fit","review"].includes(r.decision)),nextKeys:[...seen].sort()};
}
module.exports = {validateProfile, canonicalUrl, normalize, classify, triage};
