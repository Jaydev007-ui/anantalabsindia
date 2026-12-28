// Chetak 1.2 Enterprise Originality Engine — Comprehensive Automated Test Suite
// Covers all 28 audit checks + Layers 1-5 + Security + SSRF + robots.txt + Concurrent Atomic Credits.

import assert from "node:assert/strict";
import crypto from "node:crypto";
import {
  OriginalityFixer,
  PlagiarismChecker,
  auditRewrittenBlock,
  computeDocumentPlagiarismReport,
  extractExactNumbersList,
  parseDocumentBlocks,
  protectInlineTokens,
  restoreInlineTokens,
} from "@/lib/chetakPlagiarismEngine";
import {
  extractDocxStructureFromXml,
  patchDocumentXmlLossless,
} from "@/lib/chetakDocxXmlCore";
import {
  createZipArchiveBuffer,
  patchDocxLossless,
  readZipArchiveEntries,
} from "@/lib/chetakDocxPreserver";
import {
  createPlagiarismJobToken,
  verifyPlagiarismJobToken,
  verifySessionToken,
} from "@/lib/chetakAuth";
import {
  getDailyUsageCount,
  refundUsageCredit,
  reserveUsageCredit,
} from "@/lib/chetakDb";
import { runOriginalityAnalysis } from "@/lib/originality/engine";
import {
  buildCharShingles,
  computeMinHashSignature,
  estimateMinHashJaccard,
  jaccardSimilarity,
  levenshteinDistance,
  LshIndex,
} from "@/lib/originality/layer2Fuzzy";
import { extractAllCitations } from "@/lib/originality/layer5Citation";
import { verifyFactualIntegrity } from "@/lib/originality/factualIntegrity";
import {
  decryptAtRest,
  encryptAtRest,
  originalityStore,
} from "@/lib/originality/pgVectorStore";
import {
  isAllowedByRobotsTxt,
  isSafePublicUrl,
} from "@/lib/originality/sourceIngestion";
import { buildChetakVerificationReportHtml } from "@/lib/chetakReportHtml";
import { analyzeDocumentAiAndPlagiarism, blendLlmAiAssessment } from "@/lib/chetakAiReport";
import {
  buildDocIndex,
  findSourceRuns,
  planSegments,
  resolveSpans,
  spreadOrder,
  tokenizeDocument,
  tokenizeSource,
} from "@/lib/originality/turnitinMatcher";
import {
  createOpenDiscoveryProvider,
  discoverOpenSourcesForDocument,
} from "@/lib/originality/openWebDiscovery";
import type { SourceDocument } from "@/lib/originality/types";

interface TestResult {
  id: string;
  name: string;
  passed: boolean;
  detail?: string;
}

const results: TestResult[] = [];

async function test(id: string, name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    results.push({ id, name, passed: true });
  } catch (err) {
    results.push({
      id,
      name,
      passed: false,
      detail: err instanceof Error ? err.message : String(err),
    });
  }
}

// ---------------------------------------------------------------------------
// 1. Scientific Accuracy, Numbers, Units, Formulas & Relationship Inversions
// ---------------------------------------------------------------------------
await test("NUM-1", "Detects corrupted unit-attached numbers (500nm, 20wt%, 1.5e-6) and single digits (3 layers)", () => {
  const orig = "The coating thickness was 500nm with 20wt% HA and diffusivity 1.5e-6 m2/s at 3 layers.";
  const corrupt = "The coating thickness was 900nm with 80wt% HA and diffusivity 9.9e-2 m2/s at 9 layers.";
  const a = auditRewrittenBlock(orig, corrupt, [], "B0");
  assert.ok(a.numbersPreservedPct < 100, `Expected <100%, got ${a.numbersPreservedPct}%`);
});

await test("NUM-2", "Detects sign flip (+20 C -> -20 C)", () => {
  const orig = "Samples were annealed at 20 C for 120 minutes.";
  const corrupt = "Specimens underwent annealing at -20 C over 120 minutes.";
  const a = auditRewrittenBlock(orig, corrupt, [], "B0");
  assert.ok(a.numbersPreservedPct < 100, `Expected <100%, got ${a.numbersPreservedPct}%`);
});

await test("NUM-3", "Detects dropped duplicate numeric value (two 50s -> one 50)", () => {
  const orig = "Stress reached 50 MPa while ambient temperature remained 50 C during testing.";
  const corrupt = "Peak stress hit 50 MPa while ambient temperature stayed low during testing.";
  const a = auditRewrittenBlock(orig, corrupt, [], "B0");
  assert.ok(a.numbersPreservedPct < 100, `Expected <100%, got ${a.numbersPreservedPct}%`);
});

await test("NUM-4", "extractExactNumbersList distinguishes -40 and 1.5e-6 from +40 and 1.5e+6", () => {
  const orig = extractExactNumbersList("Threshold was -40 C and rate 1.5e-6 s-1.");
  const corrupt = extractExactNumbersList("Threshold was +40 C and rate 1.5e+6 s+1.");
  assert.notDeepEqual(orig, corrupt);
});

await test("NUM-5", "computeDocumentPlagiarismReport sets allIntegrityChecksPassed=false on numeric corruption", () => {
  const orig = "Mean hardness peaked at 439.83 HV1 with open porosity climbing from 12% to 21%.";
  const corrupt = "Peak hardness reached 111.11 HV1 while open porosity rose from 99% to 88%.";
  const a = auditRewrittenBlock(orig, corrupt, [], "B0");
  const rep = computeDocumentPlagiarismReport({
    mode: "canvas_vault",
    audits: [a],
    secondPassBlocks: 0,
    fallbackOriginalBlocks: 0,
    tablesLocked: 0,
    diagramsLocked: 0,
    imagesLocked: 0,
    equationsLocked: 0,
    referencesLocked: 0,
  });
  assert.equal(rep.allIntegrityChecksPassed, false);
});

await test("FACT-1", "verifyFactualIntegrity flags altered chemical formula (TiO2 -> Al2O3) and missing unit (MPa)", () => {
  const f = verifyFactualIntegrity(
    "Adding TiO2 increased yield strength to 450 MPa.",
    "Adding Al2O3 increased yield strength to 450."
  );
  assert.equal(f.preserved, false);
  assert.ok(f.missingFormulas.includes("TiO2"));
  assert.ok(f.missingUnits.includes("MPa"));
});

await test("FACT-2", "verifyFactualIntegrity flags relationship inversion (increased -> decreased)", () => {
  const f = verifyFactualIntegrity(
    "Higher sintering temperature significantly increased hardness of the ceramic layer.",
    "Higher sintering temperature significantly decreased hardness of the ceramic layer."
  );
  assert.equal(f.needsHumanReview, true);
  assert.ok(f.relationshipInversions.length > 0);
});

// ---------------------------------------------------------------------------
// 2. Equations & Inline Token Vault
// ---------------------------------------------------------------------------
await test("EQ-1", "Currency + spaced math on same line vaults math only", () => {
  const v = protectInlineTokens("Fabrication cost $50 per unit, while stress followed $\\sigma = E\\varepsilon$ accurately.");
  assert.ok(Object.values(v.tokenMap).includes("$\\sigma = E\\varepsilon$"));
});

await test("EQ-1b", "Currency + parenthesized math ($50/unit ($sigma=E*eps$)) vaults cleanly", () => {
  const v = protectInlineTokens("Costs reached $50/unit ($\\sigma = E\\varepsilon$) during pilot runs.");
  assert.ok(
    Object.values(v.tokenMap).includes("$\\sigma = E\\varepsilon$"),
    `Got tokenMap=${JSON.stringify(v.tokenMap)}`
  );
});

await test("EQ-2", "Inline display math $$...$$ inside prose paragraph is vaulted & restored", () => {
  const text = "The governing law $$E = mc^2$$ describes mass-energy equivalence cleanly.";
  const v = protectInlineTokens(text);
  assert.ok(Object.values(v.tokenMap).includes("$$E = mc^2$$"));
  assert.equal(restoreInlineTokens(v.protectedText, v.tokenMap), text);
});

await test("EQ-3", "Standard $...$ and \\(...\\) inline equations round-trip exactly", () => {
  const text = "Energy follows $E = mc^2$ and geometry follows \\(a^2+b^2=c^2\\) in flat space.";
  const v = protectInlineTokens(text);
  assert.equal(v.requiredTokens.length, 2);
  assert.equal(restoreInlineTokens(v.protectedText, v.tokenMap), text);
});

// ---------------------------------------------------------------------------
// 3. Citations (Layer 5)
// ---------------------------------------------------------------------------
await test("CIT-1", "Detects missing (Smith et al., 2024) citation", () => {
  const a = auditRewrittenBlock(
    "Gradient scaffolds improve osteointegration (Smith et al., 2024).",
    "Layered biomedical scaffolds enhance bone bonding.",
    [],
    "B0"
  );
  assert.ok(a.missingCitations.includes("(Smith et al., 2024)"), `Got ${JSON.stringify(a.missingCitations)}`);
});

await test("CIT-2", "Detects multi-source & Unicode narrative citations (Müller (2022), (Smith, 2020; Jones, 2021))", () => {
  const found = extractAllCitations("As Müller (2022) showed, graded alloys resist fatigue (Smith, 2020; Jones, 2021).");
  assert.ok(found.length >= 3, `Expected >=3 citations, got ${found.length}: ${JSON.stringify(found)}`);
});

await test("CIT-3", "Detects numeric citations [1] and [2-5]", () => {
  const a = auditRewrittenBlock(
    "Prior studies [1] and recent trials [2-5] verified this alloy.",
    "Earlier work and recent trials verified this alloy.",
    [],
    "B0"
  );
  assert.equal(a.missingCitations.length, 2);
});

// ---------------------------------------------------------------------------
// 4. DOCX Integrity & ZIP Bomb Protection
// ---------------------------------------------------------------------------
await test("DOCX-1", "Majority run formatting prevents bolding entire paragraph", () => {
  const xml = `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Note: </w:t></w:r><w:r><w:t>Hydroxyapatite improves bone integration in clinical trials significantly.</w:t></w:r></w:p></w:body></w:document>`;
  const ext = extractDocxStructureFromXml({ documentXml: xml });
  const id = ext.proseParagraphs[0].id;
  const patched = patchDocumentXmlLossless(xml, { [id]: "Observation: Hydroxyapatite enhances osseointegration during clinical studies." });
  assert.equal(patched.documentXml.includes("<w:b/>"), false);
});

await test("DOCX-2", "Preserves bookmarks and <w:fldSimple> and locks comment ranges", () => {
  const xml = `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:bookmarkStart w:id="0" w:name="sec_intro"/><w:r><w:t>Graded titanium alloys are widely studied in </w:t></w:r><w:fldSimple w:instr=" REF _Ref123 "><w:r><w:t>Section 2</w:t></w:r></w:fldSimple><w:r><w:t> for load-bearing orthopedic implants.</w:t></w:r><w:bookmarkEnd w:id="0"/></w:p></w:body></w:document>`;
  const ext = extractDocxStructureFromXml({ documentXml: xml });
  const p = ext.proseParagraphs[0];
  const patched = patchDocumentXmlLossless(xml, { [p.id]: p.text.replace("widely studied", "extensively examined") });
  assert.ok(patched.documentXml.includes("bookmarkStart"));
  assert.ok(patched.documentXml.includes("bookmarkEnd"));
  assert.ok(patched.documentXml.includes("w:fldSimple"));
});

await test("DOCX-3", "Locks paragraphs containing Track Changes or comment ranges untouched", () => {
  const xml = `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:commentRangeStart w:id="1"/><w:r><w:t>Reviewed paragraph with enough words inside comment range.</w:t></w:r><w:commentRangeEnd w:id="1"/></w:p></w:body></w:document>`;
  const ext = extractDocxStructureFromXml({ documentXml: xml });
  assert.equal(ext.proseParagraphs.length, 0);
});

await test("DOCX-4", "Rejects un-restored ⟦T1⟧ token instead of silently deleting it", () => {
  const xml = `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>This alloy reached 439.83 HV1 at room temperature during testing.</w:t></w:r></w:p></w:body></w:document>`;
  const ext = extractDocxStructureFromXml({ documentXml: xml });
  const id = ext.proseParagraphs[0].id;
  const patched = patchDocumentXmlLossless(xml, { [id]: "This alloy achieved ⟦T1⟧ at ambient conditions during testing." });
  assert.equal(patched.skippedParagraphs, 1);
  assert.equal(patched.patchedParagraphs, 0);
});

await test("DOCX-5", "unescapeXml safely handles out-of-range XML codepoints", () => {
  const xml = `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Test &#x110000; invalid codepoint in prose paragraph here.</w:t></w:r></w:p></w:body></w:document>`;
  const ext = extractDocxStructureFromXml({ documentXml: xml });
  assert.equal(ext.proseParagraphs.length, 1);
});

await test("DOCX-6", "ZIP roundtrip preserves binary media byte-for-byte", () => {
  const media = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
  const zipBuf = createZipArchiveBuffer(
    new Map([
      ["word/document.xml", Buffer.from(`<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Original scientific prose paragraph with enough words to rewrite cleanly.</w:t></w:r></w:p></w:body></w:document>`)],
      ["word/media/image1.png", media],
    ])
  );
  const patched = patchDocxLossless(zipBuf, { D0: "Rewritten scientific prose paragraph keeping every technical meaning intact." });
  const out = readZipArchiveEntries(patched.buffer);
  assert.equal(patched.patchedParagraphs, 1);
  assert.ok(out.get("word/media/image1.png")?.equals(media));
});

await test("DOCX-7", "Blocks ZIP bomb (20MB XML compressed to ~20KB)", () => {
  const huge = Buffer.alloc(20 * 1024 * 1024, 0x41);
  const bombZip = createZipArchiveBuffer(new Map([["word/document.xml", huge]]));
  assert.throws(() => readZipArchiveEntries(bombZip), /size limit|compression ratio/i);
});

await test("DOCX-8", "Inline <mc:AlternateContent> keeps exact position via ⟦X1⟧ token", () => {
  const xml = `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"><w:body><w:p><w:r><w:t>First sentence discusses titanium alloy stiffness. </w:t></w:r><mc:AlternateContent><mc:Choice><m:oMath><m:r><m:t>E=110GPa</m:t></m:r></m:oMath></mc:Choice></mc:AlternateContent><w:r><w:t> Second sentence reports measured fatigue life cleanly.</w:t></w:r></w:p></w:body></w:document>`;
  const ext = extractDocxStructureFromXml({ documentXml: xml });
  const p = ext.proseParagraphs[0];
  assert.ok(p.text.includes("⟦X1⟧"), "Expected inline ⟦X1⟧ token for mc:AlternateContent");
  const patched = patchDocumentXmlLossless(xml, { [p.id]: "Opening line covers alloy stiffness. ⟦X1⟧ Closing line reports fatigue life." });
  assert.ok(patched.documentXml.indexOf("Opening line") < patched.documentXml.indexOf("<mc:AlternateContent>"));
});

// ---------------------------------------------------------------------------
// 5. Security, Auth, Credit Atomicity, Encryption, SSRF & robots.txt
// ---------------------------------------------------------------------------
await test("AUTH-1", "Refuses forged token signed with old hardcoded public secret in production", () => {
  const prevEnv = process.env.NODE_ENV;
  const prevSecret = process.env.CHETAK_AUTH_SECRET;
  const prevNext = process.env.NEXTAUTH_SECRET;
  try {
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    process.env.CHETAK_AUTH_SECRET = crypto.randomBytes(32).toString("hex");
    delete process.env.NEXTAUTH_SECRET;
    const oldSecret = crypto.createHash("sha256").update("ananta-labs-chetak-1-1-local-session-secret").digest();
    const enc = Buffer.from(JSON.stringify({ uid: "evil", email: "x@y.com", plan: "ultra", exp: Math.floor(Date.now() / 1000) + 3600 })).toString("base64url");
    const sig = crypto.createHmac("sha256", oldSecret).update(enc).digest("base64url");
    assert.equal(verifySessionToken(`${enc}.${sig}`), null);
  } finally {
    (process.env as Record<string, string | undefined>).NODE_ENV = prevEnv;
    if (prevSecret === undefined) delete process.env.CHETAK_AUTH_SECRET;
    else process.env.CHETAK_AUTH_SECRET = prevSecret;
    if (prevNext === undefined) delete process.env.NEXTAUTH_SECRET;
    else process.env.NEXTAUTH_SECRET = prevNext;
  }
});

await test("JOB-1", "Signed jobToken binds to user and rejects tampering", () => {
  const tok = createPlagiarismJobToken("user_A", 5);
  assert.ok(verifyPlagiarismJobToken(tok, "user_A"));
  assert.equal(verifyPlagiarismJobToken(tok, "user_B"), null);
  assert.equal(verifyPlagiarismJobToken(tok.slice(0, -1) + "X", "user_A"), null);
});

await test("CREDIT-CONC", "Concurrent reserveUsageCredit strictly enforces limit of 2 across 10 simultaneous calls", async () => {
  const key = `test_conc_${crypto.randomBytes(4).toString("hex")}`;
  const dateKey = "2026-12-28_test";
  const outcomes = await Promise.all(
    Array.from({ length: 10 }, () => reserveUsageCredit(key, dateKey, 2))
  );
  const granted = outcomes.filter((o) => o.reserved).length;
  assert.equal(granted, 2, `Expected exactly 2 reservations, got ${granted}`);
  await refundUsageCredit(key, dateKey);
  const afterRefund = await getDailyUsageCount(key, dateKey);
  assert.equal(afterRefund, 1);
});

await test("PRIV-1", "AES-256-GCM encryption at rest round-trips and enforces cross-user isolation in store", async () => {
  const cipher = encryptAtRest("Confidential unpublished manuscript text.");
  assert.equal(cipher.includes("Confidential"), false);
  assert.equal(decryptAtRest(cipher), "Confidential unpublished manuscript text.");

  const u1 = await originalityStore.ingestDocument({
    userId: "tenant_1",
    title: "Private Draft",
    text: "Proprietary quantum sensor calibration protocol at 4.2 K for aerospace navigation.",
  });
  const u2Docs = await originalityStore.listUserDocuments("tenant_2");
  assert.equal(u2Docs.some((d) => d.id === u1.document.id), false);
  const deletedByWrongUser = await originalityStore.deleteUserDocument("tenant_2", u1.document.id);
  assert.equal(deletedByWrongUser, false);
  const deletedByOwner = await originalityStore.deleteUserDocument("tenant_1", u1.document.id);
  assert.equal(deletedByOwner, true);
});

await test("SSRF-1", "isSafePublicUrl blocks localhost, RFC1918, cloud metadata IP, and file://", () => {
  assert.equal(isSafePublicUrl("http://127.0.0.1/admin").safe, false);
  assert.equal(isSafePublicUrl("http://169.254.169.254/latest/meta-data/").safe, false);
  assert.equal(isSafePublicUrl("http://10.0.0.5/internal").safe, false);
  assert.equal(isSafePublicUrl("http://192.168.1.1/").safe, false);
  assert.equal(isSafePublicUrl("file:///etc/passwd").safe, false);
  assert.equal(isSafePublicUrl("https://arxiv.org/abs/2401.00001").safe, true);
});

await test("ROBOTS-1", "isAllowedByRobotsTxt respects Disallow and Allow precedence", () => {
  const robots = `User-agent: *\nDisallow: /private/\nAllow: /private/public-paper.html\n`;
  assert.equal(isAllowedByRobotsTxt(robots, "/private/secret.html"), false);
  assert.equal(isAllowedByRobotsTxt(robots, "/private/public-paper.html"), true);
  assert.equal(isAllowedByRobotsTxt(robots, "/articles/open.html"), true);
});

// ---------------------------------------------------------------------------
// 6. Multi-Layer Detection Engine, MinHash/LSH & Non-Additive Deduplicated Scoring
// ---------------------------------------------------------------------------
await test("FUZZY-1", "Levenshtein, Jaccard, MinHash, and LSH retrieve near-duplicate sentence", () => {
  const a = "functionally graded titanium hydroxyapatite scaffolds improve bone integration";
  const b = "functionally graded titanium hydroxyapatite implants improve bone bonding";
  assert.ok(levenshteinDistance(a, b) > 0);
  const shA = buildCharShingles(a, 5);
  const shB = buildCharShingles(b, 5);
  const trueJac = jaccardSimilarity(shA, shB);
  const sigA = computeMinHashSignature(shA);
  const sigB = computeMinHashSignature(shB);
  const estJac = estimateMinHashJaccard(sigA, sigB);
  assert.ok(Math.abs(trueJac - estJac) < 0.25, `trueJac=${trueJac.toFixed(2)}, estJac=${estJac.toFixed(2)}`);
  const lsh = new LshIndex<string>();
  lsh.add("doc1", sigA);
  assert.ok(lsh.query(sigB).some((x) => x.item === "doc1"));
});

await test("ENGINE-1", "5-layer orchestrator returns non-additive scores, exclusions, and exact offsets", async () => {
  const sources: SourceDocument[] = [
    {
      id: "src_bio",
      title: "BioScaffolds 2024",
      author: "Smith",
      year: 2024,
      doi: "10.1000/test.2024",
      sourceType: "crossref",
      retrievedAt: new Date().toISOString(),
      text: "Waste eggshell hydroxyapatite blended with 316L stainless steel reached peak hardness of 439.83 HV1 at 5 wt% reinforcement. Sunlight powers food synthesis inside green plant foliage through chlorophyll absorption.",
    },
  ];
  const doc = [
    "Waste eggshell hydroxyapatite blended with 316L stainless steel reached peak hardness of 439.83 HV1 at 5 wt% reinforcement (Smith, 2024).",
    "Solar illumination drives nutrient production inside green leaves via chlorophyll.",
    "Our independent bench calibration confirmed stable furnace ramp rates across all thermal cycles.",
    "",
    "## References",
    "[1] Smith, A. (2024). BioScaffolds. https://doi.org/10.1000/test.2024",
  ].join("\n\n");

  const report = await runOriginalityAnalysis({ title: "Audit Paper", documentText: doc, sources });
  assert.ok(report.scores.overallSimilarityPct > 0);
  assert.ok(report.scores.overallSimilarityPct <= 100);
  assert.ok(report.scores.exactMatchPct > 0);
  assert.ok(report.exclusions.bibliographyExcludedChars > 0);
  assert.ok(report.matches.some((m) => m.matchType === "exact" && m.attributionStatus === "attributed"));
  assert.ok(report.matches.every((m) => doc.slice(m.startOffset, m.endOffset) === m.originalText));
});

await test("PLAG-1", "PlagiarismChecker detects exact copied and dense semantic reworded sentences", async () => {
  const fakeEmbed = async (texts: string[]) =>
    texts.map((t) =>
      t.toLowerCase().includes("sunlight") || t.toLowerCase().includes("solar") ? [1, 0] : [0, 1]
    );
  const checker = new PlagiarismChecker({ n: 5, exact: 0.4, meaning: 0.82, embed: fakeEmbed });
  const rep = await checker.check(
    "Plants make their own food using energy from sunlight. Solar illumination powers food production in green foliage. Birds migrate south every winter season.",
    { BioBook: "Plants make their own food using energy from sunlight." }
  );
  assert.equal(rep.matches.filter((m) => m.type === "copied").length, 1);
  assert.equal(rep.matches.filter((m) => m.type === "reworded").length, 1);
});

await test("CHECKMANY-1", "OriginalityFixer.checkMany matches check() and runs fast on 20x50KB sources", () => {
  const sources: Record<string, string> = {};
  const chunk = "Functionally graded titanium hydroxyapatite composite scaffolds exhibit improved mechanical strength across sintering temperatures. ";
  for (let i = 0; i < 20; i++) {
    sources[`S${i}`] = (`Unique marker ${i}. ` + chunk).repeat(350).slice(0, 50000);
  }
  const blocks = Array.from({ length: 30 }, (_, i) => ({
    id: `B${i}`,
    text: "Functionally graded titanium hydroxyapatite composite scaffolds exhibit improved mechanical strength across sintering temperatures.",
  }));
  const fixer = new OriginalityFixer(async () => null, { n: 5, threshold: 0.4, maxTries: 1 });
  const t0 = performance.now();
  const res = fixer.checkMany(blocks, sources);
  const ms = Math.round(performance.now() - t0);
  assert.equal(res.length, 30);
  assert.ok(res.every((r) => r.matches.length === 1));
  assert.ok(ms < 1000, `checkMany took ${ms}ms`);
});

await test("HTML-1", "buildChetakVerificationReportHtml escapes XSS payloads", () => {
  const rep = analyzeDocumentAiAndPlagiarism({
    title: `<script>alert(1)</script>`,
    content: `Plants make their own food using energy from sunlight <img src=x onerror=alert(2)> in gardens.`,
    referenceSources: { "<svg onload=alert(3)>": "Plants make their own food using energy from sunlight in gardens." },
  });
  const html = buildChetakVerificationReportHtml(rep);
  assert.equal(html.includes("<script>alert(1)</script>"), false);
  assert.equal(html.includes("<img src=x onerror=alert(2)>"), false);
  assert.equal(html.includes("<svg onload=alert(3)>"), false);
});

await test("PARSE-PERF", "parseDocumentBlocks handles 270KB document quickly", () => {
  const para = "Functionally graded materials combine metallic strength with ceramic bioactivity across continuous compositional gradients in orthopedic implants. ".repeat(4);
  const doc = Array.from({ length: 450 }, (_, i) => `## Section ${i}\n\n${para}`).join("\n\n");
  const t0 = performance.now();
  const parsed = parseDocumentBlocks(doc);
  const ms = Math.round(performance.now() - t0);
  assert.equal(parsed.stats.prose, 450);
  assert.ok(ms < 50, `parseDocumentBlocks took ${ms}ms`);
});

await test("TURNITIN-1", "5-shingle diagonal matcher bridges 1-2 edited words inside copied run", () => {
  const srcText = "Functionally graded titanium hydroxyapatite composite scaffolds exhibit improved mechanical strength and bone ingrowth across multiple sintering temperatures.";
  const docText = "Functionally graded titanium hydroxyapatite composite scaffolds display improved mechanical strength and bone ingrowth across multiple sintering temperatures.";
  const doc = tokenizeDocument(docText, { excludeQuotes: false });
  const idx = buildDocIndex(doc);
  const runs = findSourceRuns(doc, idx, tokenizeSource(srcText, doc), { minRun: 7, maxGap: 2 });
  assert.equal(runs.length, 1);
  assert.ok(runs[0].end - runs[0].start >= 16, `Expected bridged run >=16 words, got ${runs[0].end - runs[0].start}`);
});

await test("TURNITIN-2", "resolveSpans assigns each word to the primary source with largest coverage", () => {
  const docText = "Functionally graded titanium hydroxyapatite composite scaffolds improve bone integration across multiple sintering temperatures during mechanical testing.";
  const doc = tokenizeDocument(docText, { excludeQuotes: false });
  const idx = buildDocIndex(doc);
  const fullSrc = docText;
  const partialSrc = "Functionally graded titanium hydroxyapatite composite scaffolds improve bone integration.";
  const resolved = resolveSpans(doc, [
    { key: "mirror", title: "Partial Mirror", runs: findSourceRuns(doc, idx, tokenizeSource(partialSrc, doc)) },
    { key: "primary", title: "Primary Full Paper", runs: findSourceRuns(doc, idx, tokenizeSource(fullSrc, doc)) },
  ]);
  assert.equal(resolved.sources.length, 1);
  assert.equal(resolved.sources[0].key, "primary");
  assert.equal(resolved.stats.overallPercent, 100);
});

await test("TURNITIN-3", "van der Corput spreadOrder distributes queries evenly across manuscript segments", () => {
  const text = Array.from({ length: 12 }, (_, i) => `Section ${i} experimental investigation explores distinct composite microstructure characterization number ${i}.`).join(" ");
  const doc = tokenizeDocument(text, { excludeQuotes: true });
  const segs = planSegments(doc, { segmentWords: 20, queryWords: 6 });
  const order = spreadOrder(segs.length);
  assert.equal(order.length, segs.length);
  assert.equal(new Set(order).size, segs.length);
});

await test("DISC-1", "openWebDiscovery circuit-breaks blocked engine and reports warning instead of silent 0%", async () => {
  let blockedCalls = 0;
  const provider = createOpenDiscoveryProvider({
    failureLimit: 2,
    engines: [
      {
        name: "MockBlocked",
        gapMs: 0,
        run: async () => {
          blockedCalls++;
          return { sources: [], blocked: true, message: "HTTP 429 rate limit" };
        },
      },
      {
        name: "MockGood",
        gapMs: 0,
        run: async () => ({
          sources: [
            {
              id: "mock:1",
              title: "Mock FGM Study",
              sourceType: "openalex",
              retrievedAt: new Date().toISOString(),
              text: "Functionally graded titanium hydroxyapatite composite scaffolds improve mechanical strength across sintering temperatures.",
            },
          ],
        }),
      },
    ],
  });
  const docText = Array.from({ length: 4 }, (_, i) =>
    `Segment ${i}: Functionally graded titanium hydroxyapatite composite scaffolds improve mechanical strength across sintering temperatures. ` +
    `Additional characterization evaluates corrosion resistance and fatigue durability across biomedical loading cycles in orthopedic devices ${i}. ` +
    `Further measurements verify pore connectivity and fluid permeability throughout graded ceramic layers under physiological saline conditions.`
  ).join(" ");
  const res = await discoverOpenSourcesForDocument(docText, { maxQueries: 4, provider });
  assert.equal(blockedCalls, 2, "Circuit breaker should stop calling blocked engine after failureLimit=2");
  assert.ok(res.warnings.some((w) => w.includes("MockBlocked")));
  assert.ok(res.resolved.stats.matchedWords >= 7);
});

await test("DOCX-SUP", "Word superscript/subscript runs convert to readable Unicode ((z/h)ⁿ, H₂O)", () => {
  const xml = `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Volume fraction follows (z/h)</w:t></w:r><w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:t>n</w:t></w:r><w:r><w:t> inside aqueous H</w:t></w:r><w:r><w:rPr><w:vertAlign w:val="subscript"/></w:rPr><w:t>2</w:t></w:r><w:r><w:t>O media during testing.</w:t></w:r></w:p></w:body></w:document>`;
  const ext = extractDocxStructureFromXml({ documentXml: xml });
  assert.ok(ext.text.includes("(z/h)ⁿ"), `Expected (z/h)ⁿ in "${ext.text}"`);
  assert.ok(ext.text.includes("H₂O"), `Expected H₂O in "${ext.text}"`);
});

await test("REPORT-1", "Deduplicates AI signals, drops citation-heavy false positive, and embeds 5-layer table in HTML report", async () => {
  const base = analyzeDocumentAiAndPlagiarism({
    title: "Biomedical FGM",
    content: "Biomedical devices adjust composition, porosity, and microstructure. Engineers balance load transfer, fracture resistance, and integration.",
  });
  const blended = blendLlmAiAssessment(base, {
    aiPct: 40,
    signals: ["stacked inline comma lists", "excessive citation-heavy academic tone"],
    summary: "Short direct summary.",
  });
  assert.equal(blended.detectedAiSignals.filter((s) => s.toLowerCase().includes("comma list")).length, 1);
  assert.equal(blended.detectedAiSignals.some((s) => s.toLowerCase().includes("citation-heavy")), false);

  const origRep = await runOriginalityAnalysis({
    title: "Biomedical FGM",
    documentText: "Biomedical devices adjust composition, porosity, and microstructure.",
    sources: [
      {
        id: "oa:1",
        title: "OpenAlex FGM Paper",
        sourceType: "openalex",
        doi: "10.1000/oa.1",
        url: "https://doi.org/10.1000/oa.1",
        retrievedAt: new Date().toISOString(),
        text: "Biomedical devices adjust composition, porosity, and microstructure.",
      },
    ],
  });
  const html = buildChetakVerificationReportHtml(blended, undefined, origRep);
  assert.ok(html.includes("Overall (Dedup)"));
  assert.ok(html.includes("OpenAlex FGM Paper"));
});

const passed = results.filter((r) => r.passed).length;
const failed = results.filter((r) => !r.passed).length;
console.log(JSON.stringify({ total: results.length, passed, failed, results }, null, 2));
if (failed > 0) process.exit(1);
