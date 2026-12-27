// Builds app/samples.js and docs/word-candidates.html for Version 2 from ml/tst.json, ml/repairs.json, ml/reader.json and ml/judges.py.
// Example words use letters from one test writer, lined up on a baseline with even gaps. Misread letters must
// have a small repair (REPAIR settings below) and both judges must misread the originals.
// Judges' answers for all test letters are cached once under /tmp/nearly so later runs are fast.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { pathToFileURL, fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const ML = process.env.NEARLY_ML_DIR ? path.resolve(process.env.NEARLY_ML_DIR) : path.join(ROOT, 'ml');
const TST_PATH = process.env.NEARLY_TST ? path.resolve(process.env.NEARLY_TST) : path.join(ML, 'tst.json');
const REPAIRS_PATH = process.env.NEARLY_REPAIRS ? path.resolve(process.env.NEARLY_REPAIRS) : path.join(ML, 'repairs.json');
const OUT_PATH = process.env.NEARLY_OUT ? path.resolve(process.env.NEARLY_OUT) : path.join(ROOT, 'app', 'samples.js');
const DOC_PATH = process.env.NEARLY_DOC ? path.resolve(process.env.NEARLY_DOC) : path.join(ROOT, 'docs', 'word-candidates.html');
const READER_PATH = process.env.NEARLY_READER ? path.resolve(process.env.NEARLY_READER) : path.join(ML, 'reader.json');
const WEIGHTS_JS = path.join(ROOT, 'app', 'weights.js');
const JUDGES_PY = path.join(ML, 'judges.py');
const RAW_PATH = path.join(ROOT, 'data', 'raw', 'ujipenchars2.txt');
const CACHE_DIR = process.env.NEARLY_CACHE_DIR ? path.resolve(process.env.NEARLY_CACHE_DIR) : '/tmp/nearly';

// Keep in step with REPAIR in app/app.js.
const OK_P = Number(process.env.NEARLY_OKP || 0.7);
const MAX_MOVE = Number(process.env.NEARLY_MAXMOVE || 0.25);
const PREFER_MOVE = 0.15;
const CLEAR_TOP = 6;
const TOP_CANDIDATES = 16;
const MUST_INCLUDE = { word: 'canvas', writer: 'tst_UPV_W48' };
// Final example words, in the order they appear in the app. Each must have 2 to 4 misreads, all repaired, and both judges must read every bent letter right.
const FIXED_WORDS = (process.env.NEARLY_WORDS || 'puzzle@tst_UPV_W30,love@tst_UPV_W42,monkey@tst_UPV_W60,silver@tst_UPV_W42').split(',').map((x) => ({ word: x.split('@')[0], writer: x.split('@')[1] }));
const CREDIT = 'Real letters by one writer, lined up. The computer never trained on this writer. UJI Pen Characters v2, CC BY 4.0.';
const GAP_FRACTION = 0.25; // gap between ink edges as a fraction of the x-height
const X_ONLY = 'acemnorsuvwxz', DESC = 'gjpqy';

const WORD_TEXT = `
able ache acid acre aged aide alley almond amber angel angry animal ankle answer apple april apron
arch arena argue arise armor arrow aside asset attic august aunt author autumn avenue awake award away
baby bacon badge bakery balance ball balloon banana bandage bank barely barn barrel basket batch bath
battery beach bean beard beast beauty because become bedroom before begin behind being belief bell
belly belong below belt bench bend berry beside best better between bicycle big bill bird birth
biscuit bit bite bitter black blade blame blank blanket blast blaze blend bless blind blink block
blood bloom blossom blouse blue blunt blush board boast boat body boil bold bolt bone bonus book
boot border bore born borrow boss bottle bottom bought bounce bound bowl box boy brain brake branch
brave bread break breakfast breath breeze brick bridge brief bright bring brisk broad broken broom
brother brown brush bubble bucket buckle budget build bulb bull bunch bundle bunny burden burn burst
bury bus bush busy butter button buyer cabin cable cage cake calm came camel camera camp canal candle
candy cane cannon canoe canvas canyon cap cape capital captain car card care career cargo carpet carrot
carry cart carve case cash castle cat catch cattle cause cave ceiling celery cell cellar cement cent
center cereal certain chain chair chalk champion chance change channel chapter charge charity charm
chart chase cheap cheat check cheek cheer cheese cherry chest chew chicken chief child chili chill
chimney chin chip choice choose chop chorus chose chosen church circle circus citizen city civil claim
clap class clean clear clerk clever click cliff climb clinic clip cloak clock close cloth cloud clown
club clue coach coal coast coat cobweb cocoa coffee coin cold collar collect college color column comb
come comfort comic common company compare compass complete cone confirm connect cook cool copy coral
cord core corner corn correct cost cottage cotton couch cough could count counter country couple course
court cousin cover cow crack cradle craft crane crash crate crayon crazy cream create credit creek crew
cricket crime crisp critic crop cross crowd crown cruel crumb crush crust cry cube cuff culture cup
cupboard curb cure curious curl current curtain curve cushion custom cut cute cycle dad daily dairy
daisy damage damp dance danger dare dark darling dart dash data date daughter dawn day dead deaf deal
dear debate debt decade decent decide deck declare decorate deep deer defend degree delay delete
deliver demand dentist deny depart depend deposit depth deputy derive describe desert design desk
despair dessert destroy detail detect develop device devote diamond diary dice did diet differ difficult
dig digital dim dime dinner dinosaur direct dirt dirty disagree discover disease dish dismiss display
distance ditch dive divide division dizzy dock doctor dodge dog doll dollar dolphin dome donkey door
dose double doubt dough dove down dozen draft drag dragon drain drama draw drawer dream dress drift
drill drink drive drop drought drown drum dry duck due dull dumb dump during dusk dust duty dwarf dwell
each eager eagle ear early earn earth ease east easy eat echo edge edit educate effect effort egg eight
either elbow elder electric elephant elevator elf else emerge empty end enemy energy engine enjoy enough
enter entire entry envelope equal erase error escape especially essay even evening event ever every
evidence evil exact examine example exceed excel except exchange excite excuse exercise exist exit expect
expert explain explore export express extend extra eye eyebrow fabric face fact factor fade fail faint
fair faith fake fall false fame family famous fan fancy far fare farm fashion fast fat fatal father
fault favor fear feast feather feature february fed fee feed feel feet fell fellow felt fence festival
fever few fiber fiction field fierce fight figure file fill film filter final find fine finger finish
fire firm first fish fist fit five fix flag flame flash flat flavor flee flesh flight float flock floor
flour flow flower flu fluid flush flute fly foam focus fog fold folk follow fond food fool foot force
forecast forest forget forgive fork form formal former fortune forward fossil foster found fountain fox
frame free freeze fresh friend fright frog from front frost frown fruit fry fuel full fun function fund
funny fur furnace furniture further future fuzzy gain galaxy gallery game gap garage garbage garden garlic
gas gate gather gave gaze gear gender general gentle genius genuine get ghost giant gift giggle
girl give glad glance glass gleam glide glimpse glitter globe gloom glory glove glow glue goal goat gold
golf gone good goods goose govern gown grab grace grade grain grand grant grape graph grasp grass grave
gray graze grease great green greet grew grey grief grill grin grind grip groan grocery ground group
grow growl guard guess guest guide guilt guitar gulp gun habit hair half hall halt hammer hand handle
handsome hang happen happy harbor hard harm harmony harsh harvest hat hatch hate haul have hawk hay
hazard head heal health heap hear heart heat heavy hedge heel height held hello helmet help hen hence
herb herd here hero hers herself hey hidden hide high highway hill him himself hint hip hire his history
hit hive hobby hold hole holiday hollow home honest honey honor hook hope horizon horn horse hospital
host hot hotel hour house how however hug huge human humble humor hundred hung hungry hunt hurdle hurry
hurt husband hut ice idea ideal identify idle if ignore ill image imagine imitate impact imply import
important impossible improve impulse inch include income increase indeed index indicate indoor industry
infant inform initial injury ink inner innocent input inquiry insect inside insist inspect instead
insult intend interest into introduce invent invest invite involve iron island issue item ivory jacket
jaguar jail jam january jar jaw jazz jealous jeans jelly jewel job join joint joke jolly journey joy
judge juice july jump june jungle junior just justice keen keep kettle key kick kid kidney kill kilo kind
king kiss kit kitchen kite kitten knee kneel knife knit knock knot know knowledge lab label labor lace
lack ladder lady laid lake lamb lamp land lane language lap large laser last late laugh laundry lava law
lawn lawyer lay lazy lead leaf leak lean leap learn lease least leather leave lecture left leg legal
legend lemon lend length lens less lesson let letter level liberty library license lick lid lie life
lift light like likely limb lime limit line link lion lip liquid list listen little live lively load
loaf loan lobby local lock lodge log logic lonely long look loop loose lord lose loss lost lot loud
love lovely low loyal luck lucky luggage lumber lump lunar lunch lung machine mad made magic magnet maid
mail main major make male mall mammal man manage mango manner many map maple marble march margin marine
mark market marriage marsh mask mass master mat match mate material math matter mature maximum maybe
mayor meadow meal mean measure meat medal media medicine medium meet melt melody melon member memory
mend mental mention menu mercy merge merit merry mess message metal method middle midnight might mild
mile milk mill million mind mine mineral minimum minor mint minute miracle mirror mischief miss mistake
mix mobile model modern modest moment monday money monkey monster month mood moon moral more morning
most motel mother motion motor mound mount mouse mouth move movie mow much mud muffin mug multiply mumble
murder muscle museum mushroom music must mustard mystery myth nail name napkin narrow nation native
natural nature naughty navy near neat necessary neck need needle negative neglect neighbor neither
nephew nerve nest net network neutral never new news next nice niece night nine noble nobody nod noise
noisy none noodle noon nor normal north nose not note nothing notice notion novel november now nowhere
nuclear number nurse nut oak obey object oblige observe obtain obvious occasion occupy occur ocean
october odd odor off offer office often oil okay old olive omit once onion online only onto open opera
opinion oppose option orange orbit orchard order ordinary organ origin other ought ounce our out outer
output outside oven over overall overcome overflow owe owl own owner oxygen pace pack package pad paddle
page paid pail pain paint pair palace pale palm pancake panda panel panic pants papa paper parade parcel
pardon parent park parrot part partner party pass past pasta paste patch path patience patrol pattern
pause pavement paw pay peace peach peak peanut pear pearl peasant peculiar pedal peel peer pen pencil
penny people pepper per perfect perform perfume perhaps period permit person pest pet petal phase phone
photo phrase physical piano pick picnic picture pie piece pig pigeon pile pill pillow pilot pin pinch
pine pink pint pioneer pipe pirate pit pitch pity pizza place plain plan plane planet plank plant
plastic plate platform play player pleasant please pleasure plenty plot plow plug plum plumber plunge
plus pocket poem poet point poison polar pole police policy polish polite pollen pond pony pool poor
pop popular porch pork port portion position positive possess possible post pot potato pound pour
powder power practice praise pray preach precious precise predict prefer prepare present preserve
president press pretend pretty prevent price pride priest primary prince print prior prison private
prize probable problem proceed process produce profit program progress project promise promote proof
proper propose protect proud prove provide public pudding puddle puff pull pulse pump pumpkin punch
pupil puppy pure purple purpose purse push put puzzle pyramid quail quality quantity quarter queen
queer question quick quiet quilt quit quite quiz quote rabbit race rack radar radio radish raft rage
rail rain rainbow raise raisin rake rally ramp ran ranch random range rank rapid rare rash rate rather
ratio rattle raw ray reach react read ready real reason rebel recall receive recent record recover red
reduce reed reef reel refer reflect reform refuse regard region regret regular reject relate relax
release relief rely remain remark remedy remind remote remove rent repair repeat replace reply report
request require rescue research reserve resist resource respect respond rest result return reveal
review reward rhythm rib ribbon rice rich rid ride ridge rifle right rigid rim ring rinse riot ripe
rise risk rival river road roast rob robe robin robot rock rocket rod role roll roof room root rope
rose rot rough round route routine row royal rub rubber rubbish rude rug ruin rule ruler rumor run
runner rural rush rust sack sad saddle safe safety sail saint sake salad salary sale salmon salt same
sample sand sandwich sandy sane sang sank sap sash sat satisfy saturday sauce saucer sausage save saw
say scale scalp scan scare scarf scatter scene scent schedule scheme scholar school science scissors
scold scoop scope score scorn scout scrap scrape scratch scream screen screw script scrub sea seal
search season seat second secret section secure see seed seek seem seen seize seldom select self sell
send senior sense sentence separate september sequence series serious serve session set settle seven
several severe sew shade shadow shaft shake shall shame shape share shark sharp shave she shed sheep
sheet shelf shell shelter shift shine shiny ship shirt shock shoe shoot shop shore short shot should
shoulder shout show shower shrimp shrink shut shy sick side sigh sight sign silent silk silly silver
similar simple since sing single sink sir sister sit site situation six size skate sketch ski skill
skin skirt skull sky slab slack slam slap slate slave sled sleep sleeve slender slice slide slight slim
slope slip slipper slippery slit slow slug smart smash smell smile smoke smooth snack snail snake snap
snatch sneak sneeze sniff snow soap soar social society sock soda sofa soft soil sold soldier sole
solid solve some son song soon sore sorrow sorry sort soul sound soup sour south space spade spare spark
speak spear special speed spell spend spent spider spill spin spine spirit spit spite splash split spoil
spoke sponge spoon sport spot spray spread spring sprinkle square squash squeeze squirrel stable stack
staff stage stair stake stale stalk stall stamp stand star stare start state station stay steady steak
steal steam steel steep steer stem step stick sticky stiff still sting stir stitch stock stocking stomach
stone stood stool stoop stop store storm story stove straight strain strange strap straw stream street
strength stretch strict strike string strip stripe strong struck struggle stuck student study stuff
stumble stump style subject sudden suffer sugar suggest suit summer summit sun sunday sunny sunrise
supper supply sure surface surprise surround swallow swam swamp swan swap swear sweat sweater sweep
sweet swell swept swift swim swing switch sword symbol system table tablet tackle tail tailor take
tale talent talk tall tame tan tank tap tape target task taste taught tax taxi tea teach teacher team
tear tease teaspoon tooth telephone tell temper temple ten tend tender tennis tent term terrible test
text than thank that thaw the theater their them then there these they thick thief thin thing think
third thirst thirsty thirteen thirty this thorn those though thought thousand thread three throat
throne through throw thumb thunder thursday ticket tickle tide tidy tie tiger tight tile till timber
time tiny tip tire tired tissue title toast tobacco today toe together toilet told tomato tomorrow tone
tongue tonight too tool tooth top topic torch total touch tough tour toward towel tower town toy trace
track trade traffic trail train tram transfer trap travel tray treasure treat tree tremble trial tribe
trick trigger trim trip trouble truck true trunk trust truth try tube tuesday tumble tune tunnel turkey
turn turtle twelve twenty twice twin twist two type typical ugly umbrella uncle under understand
unfair unfold unhappy uniform union unite unit universe unless until upon upper upset urban urge use
useful usual vacation valley value van vanish variety vase vast vegetable vehicle veil velvet verse
very vessel victim victory video view village vinegar violet violin visit visitor voice volume vote
wagon waist wait wake walk wall wallet wander want war warm warn wash waste watch water wave wax way
weak wealth weapon wear weather weave web wedding wedge wednesday weed week weekend weigh weight weird
welcome well went were west western wet whale what wheat wheel when where whether which while whip
whirl whisper whistle white who whole whom whose why wide widow wife wild will willow win wind window
wine wing wink winner winter wipe wire wise wish wit witch with within without witness wolf woman wonder
wood wooden wool word wore work worker world worm worn worry worse worship worth would wound wrap
wreath wreck wrist write wrong wrote yard yarn yawn year yellow yes yesterday yet yield yoga yogurt
yolk you young your youth zebra zero zone zoo
`.trim().split(/\s+/).map((w) => w.toLowerCase()).filter((w) => w.length >= 4 && w.length <= 7 && /^[a-z]+$/.test(w));

function fail(msg) { console.error('make-samples: ' + msg); process.exit(1); }
function labelLetter(v) {
  if (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < 26) return String.fromCharCode(97 + v);
  if (typeof v !== 'string') return null;
  const t = v.trim().toLowerCase();
  return t.length === 1 && t >= 'a' && t <= 'z' ? t : null;
}
function dedupe(strokes) {
  const out = [];
  for (const st of strokes || []) {
    const cur = [];
    for (const p of st || []) {
      const x = p[0], y = p[1];
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      const q = cur[cur.length - 1];
      if (!q || q[0] !== x || q[1] !== y) cur.push([x, y]);
    }
    if (cur.length) out.push(cur);
  }
  return out;
}
function bbOf(strokes) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, n = 0;
  for (const st of strokes || []) for (const p of st) { if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1]; n++; }
  if (!n) return { x0: 0, x1: 0, y0: 0, y1: 0, w: 0, h: 0, empty: true };
  return { x0, x1, y0, y1, w: Math.max(x1 - x0, 1e-6), h: Math.max(y1 - y0, 1e-6), empty: false };
}
function median(arr) { if (!arr.length) return null; const s = arr.slice().sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; }
function pct(dMax) { return (dMax / 18 * 100).toFixed(1) + '%'; }

// One common scale per word: only y shifts, so each letter sits on the baseline.
// Letters without a descender have their bottom on the baseline; g j p q y have their body top at the typical x-height with the tail below.
function lineUpWord(letters) {
  const bbs = letters.map((l) => bbOf(l.strokes));
  const xhC = letters.map((l, i) => (X_ONLY.includes(l.letter) ? bbs[i].h : null)).filter((v) => v != null);
  let xh = median(xhC);
  if (!xh) xh = median(letters.map((l, i) => (DESC.includes(l.letter) ? null : bbs[i].h)).filter((v) => v != null));
  if (!xh) xh = (median(bbs.map((b) => b.h)) || 1) * 0.5;
  const out = [];
  letters.forEach((l, i) => {
    const b = bbs[i];
    let shift;
    if (DESC.includes(l.letter)) {
      let top = b.y0;
      if (l.letter === 'j') {
        const body = l.strokes.filter((st) => { const sb = bbOf([st]); return !(sb.h < 0.22 * b.h && sb.y1 < b.y0 + 0.35 * b.h); });
        if (body.length) top = bbOf(body).y0;
      }
      shift = -xh - top;
    } else {
      shift = -b.y1;
    }
    const strokes = l.strokes.map((st) => st.map((p) => [p[0], p[1] + shift]));
    out.push({ letter: l.letter, writer: l.writer, strokes });
  });
  const sb = out.map((l) => bbOf(l.strokes));
  return {
    letters: out, xh,
    y0: Math.min(...sb.map((b) => b.y0)), y1: Math.max(...sb.map((b) => b.y1)),
    widths: sb.map((b) => b.w), x0s: sb.map((b) => b.x0),
  };
}

async function loadReader(E) {
  if (fs.existsSync(READER_PATH)) return E.loadReader(JSON.parse(fs.readFileSync(READER_PATH, 'utf8')));
  if (fs.existsSync(WEIGHTS_JS)) {
    const mod = await import(pathToFileURL(WEIGHTS_JS).href + '?v=' + Date.now());
    const w = globalThis.NEARLY_WEIGHTS || (mod && mod.default);
    if (w && w.layers) return E.loadReader(w);
  }
  fail('no reader found at ' + READER_PATH + ' or ' + WEIGHTS_JS);
}

function dumpTrnLetters(dir) {
  const out = path.join(dir, 'trn.json');
  const py = [
    'import json, sys',
    'sys.path.insert(0, ' + JSON.stringify(ML) + ')',
    'import common',
    'recs = common.parse_ujipen(' + JSON.stringify(RAW_PATH) + ')',
    'items = []',
    'for r in recs:',
    '    if r["split"] != "trn": continue',
    '    lab = r["label"]',
    '    if len(lab) != 1 or lab < "a" or lab > "z": continue',
    '    items.append({"id": "trn:" + str(r["tag"]), "label": lab, "writer": r["writer"], "strokes": r["strokes"]})',
    'json.dump(items, open(' + JSON.stringify(out) + ', "w"))',
    'print("trn letters:", len(items))',
  ].join('\n');
  const r = spawnSync('python3.11', ['-c', py], { cwd: ROOT, encoding: 'utf8' });
  if (r.status !== 0) fail('could not parse training letters: ' + (r.stderr || r.stdout || 'python3.11 failed').slice(-600));
  if (r.stdout) process.stdout.write(r.stdout.replace(/^/gm, 'make-samples: '));
  return JSON.parse(fs.readFileSync(out, 'utf8'));
}

function runJudges(items, dir) {
  const inPath = path.join(dir, 'judge-in.json');
  const outPath = path.join(dir, 'judge-out.json');
  fs.writeFileSync(inPath, JSON.stringify(items));
  const r = spawnSync('python3.11', [JUDGES_PY, 'read', inPath, outPath], {
    cwd: ROOT, env: { ...process.env, OPENBLAS_NUM_THREADS: '1' }, stdio: 'inherit', timeout: 900000,
  });
  if (r.status !== 0) fail('judges.py read failed with status ' + r.status);
  return JSON.parse(fs.readFileSync(outPath, 'utf8'));
}

// Cache the judges' letters for every test letter once under /tmp/nearly.
function loadJudgeCache() {
  try { fs.mkdirSync(CACHE_DIR, { recursive: true }); } catch (err) { /* use cwd */ }
  const h = crypto.createHash('sha1');
  h.update(fs.readFileSync(TST_PATH));
  h.update(String(fs.statSync(JUDGES_PY).size) + ':' + (fs.existsSync(path.join(ML, 'judges.pkl')) ? fs.statSync(path.join(ML, 'judges.pkl')).mtimeMs : 0));
  const key = h.digest('hex').slice(0, 12);
  const file = path.join(CACHE_DIR, 'nearly-judge-cache-' + key + '.json');
  let data = {};
  if (fs.existsSync(file)) { try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (err) { data = {}; } }
  return { file, data, tag: key };
}

function renderCandidatesHtml(rows) {
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const MAXW = 660, PADX = 18, PADT = 30, PADB = 26;
  const items = rows.map((r) => {
    const lined = r.lined, n = r.chosen.length;
    const gapRaw = GAP_FRACTION * lined.xh;
    const sumW = lined.widths.reduce((s, w) => s + w, 0);
    const s = Math.min((MAXW - 2 * PADX) / (sumW + gapRaw * (n - 1)), (MAXW - 2 * PADX) / Math.max(lined.y1 - lined.y0, 1e-6) * 1.0, 210 / Math.max(lined.y1 - lined.y0, 1e-6));
    const inkW = sumW * s + gapRaw * s * (n - 1), inkH = (lined.y1 - lined.y0) * s;
    const H = Math.ceil(PADT + inkH + PADB);
    const baseY = PADT + (0 - lined.y0) * s;
    const midY = baseY - 0.55 * lined.xh * s;
    const topY = PADT;
    let xCur = PADX;
    const paths = [];
    const slots = [];
    lined.letters.forEach((L, i) => {
      const w = lined.widths[i], b = bbOf(L.strokes);
      const xOff = PADX + (xCur - PADX);
      // place letter so its own bbox starts at the running cursor
      const mapX = (x) => PADX + (xCur - PADX) + (x - b.x0) * s;
      const mapY = (y) => PADT + (y - lined.y0) * s;
      for (const st of L.strokes) {
        if (!st.length) continue;
        if (st.length === 1) { paths.push('<circle cx="' + mapX(st[0][0]).toFixed(1) + '" cy="' + mapY(st[0][1]).toFixed(1) + '" r="' + (2.6).toFixed(1) + '" fill="#15233d"/>'); continue; }
        const d = st.map((p, k) => (k ? 'L' : 'M') + mapX(p[0]).toFixed(1) + ' ' + mapY(p[1]).toFixed(1)).join(' ');
        paths.push('<path d="' + d + '" fill="none" stroke="#15233d" stroke-width="4.2" stroke-linecap="round" stroke-linejoin="round"/>');
      }
      slots.push({ x: xCur - PADX, w: w * s, target: r.chosen[i].letter, read: r.chosen[i].m ? r.chosen[i].m.readAs : r.chosen[i].letter });
      xCur += w * s + gapRaw * s;
    });
    const reads = slots.map((sl) => {
      const shown = sl.read === '' ? '?' : sl.read;
      const bad = sl.read !== sl.target;
      return '<span class="rc' + (bad ? ' bad' : '') + '" style="left:' + (PADX + sl.x - (sl.w - Math.max(sl.w, 34)) / 2 - PADX).toFixed(1) + 'px;width:' + Math.max(sl.w, 34).toFixed(1) + 'px">' + esc(shown) + '</span>';
    }).join('');
    // make spans absolute relative to a wrapper of width MAXW; slot.x is already relative to PADX start
    const readsRow = slots.map((sl) => {
      const cw = Math.max(sl.w, 34);
      const left = clampNum(PADX + sl.x + (sl.w - cw) / 2, 0, MAXW - cw);
      const shown = sl.read === '' ? '?' : sl.read;
      const bad = sl.read !== sl.target;
      return '<span class="rc' + (bad ? ' bad' : '') + '" style="left:' + left.toFixed(1) + 'px;width:' + cw.toFixed(1) + 'px">' + esc(shown) + '</span>';
    }).join('');
    const svg = '<svg class="word-svg" width="' + MAXW + '" height="' + H + '" viewBox="0 0 ' + MAXW + ' ' + H + '" role="img" aria-label="' + esc(r.word) + ' by ' + esc(r.writer) + ', as written">' +
      '<line x1="0" y1="' + topY.toFixed(1) + '" x2="' + MAXW + '" y2="' + topY.toFixed(1) + '" stroke="#9bbcdb" stroke-width="1"/>' +
      '<line x1="0" y1="' + midY.toFixed(1) + '" x2="' + MAXW + '" y2="' + midY.toFixed(1) + '" stroke="#9bbcdb" stroke-width="1" stroke-dasharray="5 4"/>' +
      '<line x1="0" y1="' + baseY.toFixed(1) + '" x2="' + MAXW + '" y2="' + baseY.toFixed(1) + '" stroke="#6d97bd" stroke-width="2"/>' +
      paths.join('') + '</svg>';
    const moves = r.mis.map((m) => m.label + '→' + (m.readAs || '?') + ' ' + pct(m.dMax)).join(', ');
    const jOrig = r.mis.map((m) => m.label + ' read as ' + m.jSvm + ' / ' + m.jTrees).join('; ');
    const jBent = r.mis.map((m) => m.label + ' read as ' + m.bentSvm + ' / ' + m.bentTrees).join('; ');
    const flags = r.mis.map((m) => m.label + (m.bentOk ? ' ✓' : ' ·')).join(' ');
    return '<section class="cand"><h2>' + esc(r.word) + ' <small>by ' + esc(r.writer) + ' · ' + r.mis.length + ' of ' + n + ' letters misread · ' + moves + ' · width/height ' + r.effFill.toFixed(2) + '</small></h2>' +
      '<div class="word-wrap" style="width:' + MAXW + 'px">' + svg + '<div class="reads" style="height:60px">' + readsRow + '</div></div>' +
      '<p class="meta">Reader, as written: <b>' + esc(slots.map((sl) => sl.read === '' ? '?' : sl.read).join('')) + '</b> → as intended at Readable: <b>' + esc(r.word) + '</b>. Judges on originals: ' + esc(jOrig) + '. Judges on bent letters: ' + esc(jBent) + ' (' + esc(flags) + '). Tier ' + r.tier + ', moves total ' + pct(r.sumMove) + '.</p></section>';
  }).join('\n');
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>better-ocr: word candidates</title><style>' +
    'body{margin:0;padding:28px 32px 40px;background:#fff;color:#15191f;font:16px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}' +
    'h1{font-size:24px;margin:0 0 6px}p.lede{margin:0 0 22px;color:#4a5563;max-width:90ch}' +
    '.cand{border-top:1px solid #93b9db;padding:14px 0 16px}.cand h2{font-size:20px;margin:0 0 8px}.cand h2 small{font-weight:400;font-size:14px;color:#4a5563;margin-left:8px}' +
    '.word-wrap{position:relative;max-width:100%}.word-svg{display:block}.reads{position:relative;margin-top:2px}' +
    '.rc{position:absolute;top:0;text-align:center;font-weight:700;font-size:40px;line-height:52px;color:#15191f}.rc.bad{color:#ad221b;text-decoration:underline;text-decoration-thickness:2px;text-underline-offset:4px}' +
    '.meta{margin:4px 0 0;font-size:14px;color:#4a5563;max-width:92ch}' +
    '</style></head><body><h1>better-ocr: best word candidates</h1>' +
    '<p class="lede">Best ' + rows.length + ' writer and word pairs under the current rules: letters from one test writer, lined up on a baseline with even gaps, 2 to 4 misread letters, every misread has a small repair (p ≥ ' + OK_P + ', largest move ≤ ' + (MAX_MOVE * 100) + '% of the letter size), and both judges misread each original. Drawn as written (before the bend), with what the reader and the two judges made of them. Tiers: 0 = 2–4 misreads, all judged misread by both judges, all other letters judged correct; 1 = same but a correct letter was not judged correct by both; 2 = 2–4 misreads with a judge reading one original correctly; 3 = one misread.</p>' +
    items + '</body></html>';
}
function clampNum(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

async function main() {
  if (!fs.existsSync(TST_PATH)) fail('missing ' + TST_PATH);
  if (!fs.existsSync(REPAIRS_PATH)) fail('missing ' + REPAIRS_PATH);
  if (!fs.existsSync(JUDGES_PY)) fail('missing ' + JUDGES_PY);
  await import(pathToFileURL(path.join(ROOT, 'app', 'engine.js')).href);
  const E = globalThis.NearlyEngine;
  if (!E) fail('engine.js did not expose NearlyEngine');
  const reader = await loadReader(E);
  const tst = JSON.parse(fs.readFileSync(TST_PATH, 'utf8'));
  const repairs = JSON.parse(fs.readFileSync(REPAIRS_PATH, 'utf8'));
  if (!Array.isArray(tst) || !Array.isArray(repairs)) fail('tst.json and repairs.json must be lists');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nearly-samples-'));
  try {
    const words = [...new Set(WORD_TEXT)];
    if (words.length < 300) fail('word list has only ' + words.length + ' words');

    const testBy = new Map();
    for (const it of tst) {
      const label = labelLetter(it.label);
      if (!label || !Array.isArray(it.strokes) || !it.strokes.length) continue;
      const strokes = dedupe(it.strokes);
      const top = E.read(reader, strokes).top[0];
      testBy.set(String(it.id), { id: String(it.id), label, writer: String(it.writer || ''), strokes, read: top.letter, p: top.p });
    }
    // Repairs that hold under the app's REPAIR settings (check by reading the bent letter).
    const repairBy = new Map();
    let stale = 0, big = 0, notOk = 0;
    for (const r of repairs) {
      if (!r || !r.strokes || !Array.isArray(r.strokes.bent)) continue;
      const label = labelLetter(r.label);
      const it = label ? testBy.get(String(r.id)) : null;
      if (!label || !it || it.label !== label) continue;
      const key = it.id + '|' + label;
      if (repairBy.has(key)) continue;
      const entryRead = typeof r.readAs === 'string' ? r.readAs : (r.readAs === null || r.readAs === undefined ? label : String(r.readAs));
      if (it.read === label || it.read === '' || entryRead !== it.read) { stale++; continue; } // rejected letters ("?") are left for Write it again
      const dMax = Number(r.displacementMax);
      if (!Number.isFinite(dMax) || dMax < 0) continue;
      const bent = dedupe(r.strokes.bent);
      const bt = E.read(reader, bent).top;
      const ok = bt[0].letter === label && bt[0].p >= OK_P && dMax <= MAX_MOVE * 18;
      if (!ok) { notOk++; continue; }
      if (dMax / 18 >= PREFER_MOVE) { big++; continue; }
      repairBy.set(key, { id: it.id, label, readAs: it.read, dMax, dRms: Number(r.displacementRms) || 0, bent, pBent: bt[0].p });
    }

    const trn = dumpTrnLetters(tmp);
    const trnRead = trn.map((it) => {
      const strokes = dedupe(it.strokes);
      const top = E.read(reader, strokes).top[0];
      return { id: String(it.id), label: labelLetter(it.label), writer: String(it.writer || ''), strokes, read: top.letter, p: top.p };
    }).filter((x) => x.label && x.strokes.length && x.writer.startsWith('trn_'));
    const byLabel = new Map();
    for (const x of trnRead) { if (!byLabel.has(x.label)) byLabel.set(x.label, []); byLabel.get(x.label).push(x); }
    for (const list of byLabel.values()) list.sort((a, b) => (b.p - a.p) || a.id.localeCompare(b.id));
    const clearCands = [];
    for (const L of 'abcdefghijklmnopqrstuvwxyz') for (const x of (byLabel.get(L) || []).slice(0, CLEAR_TOP)) clearCands.push(x);
    const clearIdx = new Map(clearCands.map((x, i) => [x.id, i]));

    // Judges: cached answers for all test letters, plus bent letters and clear candidates for this run.
    const cache = loadJudgeCache();
    const cached = cache.data; // id -> { svm: letter, extra_trees: letter }
    const missingT = [];
    for (const it of testBy.values()) if (!(it.id in cached)) missingT.push({ id: 't|' + it.id, strokes: it.strokes });
    const extra = [];
    for (const m of repairBy.values()) if (m.bent && m.bent.length) extra.push({ id: 'b|' + m.id, strokes: m.bent });
    for (const x of clearCands) extra.push({ id: 'c|' + clearIdx.get(x.id), strokes: x.strokes });
    const extraKey = (item) => 'h:' + crypto.createHash('sha1').update(cache.tag + '|' + JSON.stringify(item.strokes)).digest('hex').slice(0, 16);
    const pending = missingT.slice();
    const extraKeys = new Map();
    for (const item of extra) { const k = extraKey(item); extraKeys.set(item.id, k); if (!(k in cached)) pending.push({ id: item.id, key: k, strokes: item.strokes }); }
    const judged = {};
    if (pending.length > 0) {
      console.log('make-samples: judges read ' + pending.length + ' letters (' + missingT.length + ' uncached test, ' + (pending.length - missingT.length) + ' uncached bent/clear)');
      const out = runJudges(pending.map((it) => ({ id: it.id, strokes: it.strokes })), tmp);
      Object.assign(judged, out);
      for (const it of missingT) {
        const j = out['t|' + it.id];
        if (!j) continue;
        cached[it.id] = { svm: j.svm && typeof j.svm.letter === 'string' ? j.svm.letter : '', extra_trees: j.extra_trees && typeof j.extra_trees.letter === 'string' ? j.extra_trees.letter : '' };
      }
      for (const it of pending) if (it.key) { const j = out[it.id]; if (j) cached[it.key] = { svm: j.svm && typeof j.svm.letter === 'string' ? j.svm.letter : '', extra_trees: j.extra_trees && typeof j.extra_trees.letter === 'string' ? j.extra_trees.letter : '' }; }
      try { fs.writeFileSync(cache.file, JSON.stringify(cached)); console.log('make-samples: judge cache updated -> ' + cache.file + ' (' + Object.keys(cached).length + ' entries)'); } catch (err) { console.warn('make-samples: could not write judge cache: ' + err.message); }
    } else {
      console.log('make-samples: judges answers loaded from cache ' + cache.file + ' (' + Object.keys(cached).length + ' entries, no judge call needed)');
    }
    const jres = {};
    for (const it of extra) jres[it.id] = cached[extraKeys.get(it.id)] || judged[it.id] || {};
    for (const it of testBy.values()) {
      const j = cached[it.id] || { svm: '', extra_trees: '' };
      it.jSvm = j.svm || null; it.jTrees = j.extra_trees || null;
      it.judgedOk = it.jSvm === it.label && it.jTrees === it.label;
      it.judgedMis = it.jSvm !== null && it.jTrees !== null && it.jSvm !== it.label && it.jTrees !== it.label;
    }
    for (const m of repairBy.values()) {
      m.judgedMis = testBy.get(m.id) ? testBy.get(m.id).judgedMis : false;
      m.jSvm = testBy.get(m.id) ? testBy.get(m.id).jSvm : null;
      m.jTrees = testBy.get(m.id) ? testBy.get(m.id).jTrees : null;
      const jb = jres['b|' + m.id] || {};
      m.bentSvm = jb.svm || null;
      m.bentTrees = jb.extra_trees || null;
      m.bentOk = m.bentSvm === m.label && m.bentTrees === m.label;
    }

    // Pools per writer and letter.
    const writers = [...new Set([...testBy.values()].map((x) => x.writer).filter((w) => w.startsWith('tst_')))].sort();
    const pool = new Map();
    for (const w of writers) for (const L of 'abcdefghijklmnopqrstuvwxyz') pool.set(w + '|' + L, { mis: [], cor: [] });
    for (const it of testBy.values()) {
      if (!it.writer.startsWith('tst_')) continue;
      const p = pool.get(it.writer + '|' + it.label);
      if (!p) continue;
      if (it.read !== it.label) {
        const m = repairBy.get(it.id + '|' + it.label);
        if (m) p.mis.push(m);
      } else {
        p.cor.push(it);
      }
    }
    for (const p of pool.values()) {
      p.mis.sort((a, b) => ((b.judgedMis ? 1 : 0) - (a.judgedMis ? 1 : 0)) || (a.dMax - b.dMax) || a.id.localeCompare(b.id));
      p.cor.sort((a, b) => ((b.judgedOk ? 1 : 0) - (a.judgedOk ? 1 : 0)) || (b.p - a.p) || a.id.localeCompare(b.id));
    }

    const candidates = [];
    for (const w of writers) {
      for (const word of words) {
        const letters = word.split('');
        const need = new Map();
        for (const L of letters) need.set(L, (need.get(L) || 0) + 1);
        let possible = true;
        for (const [L, cnt] of need) { const p = pool.get(w + '|' + L); if (!p || p.mis.length + p.cor.length < cnt) { possible = false; break; } }
        if (!possible) continue;
        const chosen = [];
        const usedMis = new Map(), usedCor = new Map();
        for (const L of letters) {
          const p = pool.get(w + '|' + L);
          const mi = usedMis.get(L) || 0, ci = usedCor.get(L) || 0;
          if (p.mis[mi]) { chosen.push({ letter: L, m: p.mis[mi] }); usedMis.set(L, mi + 1); }
          else if (p.cor[ci]) { chosen.push({ letter: L, c: p.cor[ci] }); usedCor.set(L, ci + 1); }
          else { possible = false; break; }
        }
        if (!possible) continue;
        let mis = chosen.filter((x) => x.m);
        if (mis.length > 4) {
          const excess = mis.slice().sort((a, b) => (b.m.dMax - a.m.dMax) || a.letter.localeCompare(b.letter)).slice(0, mis.length - 4);
          for (const e of excess) {
            const p = pool.get(w + '|' + e.letter), ci = usedCor.get(e.letter) || 0;
            if (!p.cor[ci]) { possible = false; break; }
            e.c = p.cor[ci]; delete e.m; usedCor.set(e.letter, ci + 1);
          }
          if (!possible) continue;
          mis = chosen.filter((x) => x.m);
        }
        if (mis.length < 1 || mis.length > 4) continue;
        const correct = chosen.filter((x) => x.c);
        const rawLetters = chosen.map((x) => ({ letter: x.letter, writer: w, strokes: (x.m ? testBy.get(x.m.id) : x.c).strokes }));
        const lined = lineUpWord(rawLetters);
        const sumW = lined.widths.reduce((s, v) => s + v, 0);
        const gapRaw = GAP_FRACTION * lined.xh;
        const effFill = (sumW + gapRaw * (letters.length - 1)) / Math.max(lined.y1 - lined.y0, 1e-6);
        const sumMove = mis.reduce((s, x) => s + x.m.dMax, 0);
        const strict = mis.every((x) => x.m.judgedMis);
        candidates.push({
          writer: w, word, chosen, mis: mis.map((x) => x.m), correct, lined, effFill, sumW, gapRaw,
          strictMis: mis.filter((x) => x.m.judgedMis).length,
          correctTotal: correct.length, correctJudged: correct.filter((x) => x.c.judgedOk).length,
          bentOk: mis.filter((x) => x.m.bentOk).length, sumMove,
        });
      }
    }
    const tiers = [[], [], [], []];
    for (const c of candidates) {
      const k = c.mis.length;
      if (k >= 2 && k <= 4 && c.strictMis === k && c.correctJudged === c.correctTotal) tiers[0].push(c);
      else if (k >= 2 && k <= 4 && c.strictMis === k) tiers[1].push(c);
      else if (k >= 2 && k <= 4) tiers[2].push(c);
      else tiers[3].push(c);
    }
    // A word needs effFill >= 1132/280 (~4.04) to fill the 1280 column at the 280px height cap.
    // Among those, prefer more misreads and then the narrowest fill so phone letters stay as tall as possible.
    const fullFill = (c) => (c.effFill >= 1132 / 280 ? 1 : 0);
    const rank = (a, b) => (fullFill(b) - fullFill(a)) || (b.mis.length - a.mis.length) || (a.effFill - b.effFill) || (b.bentOk - a.bentOk) || (a.sumMove - b.sumMove) || a.word.localeCompare(b.word);
    for (const t of tiers) t.sort(rank);
    const ranked = [].concat(tiers[0], tiers[1], tiers[2], tiers[3]);
    ranked.forEach((c, i) => { c.rank = i; });
    for (let ti = 0; ti < tiers.length; ti++) for (const c of tiers[ti]) c.tier = ti;

    // Best 16 pairs, plus "canvas" by its earlier writer if it still qualifies.
    const top = ranked.slice(0, TOP_CANDIDATES);
    const must = ranked.find((c) => c.word === MUST_INCLUDE.word && c.writer === MUST_INCLUDE.writer);
    const mustQualifies = !!(must && must.tier <= 1);
    if (mustQualifies && !top.includes(must)) { top[top.length - 1] = must; }
    // Final four example words, fixed by name and writer; fail loudly if any no longer qualifies.
    if (process.env.NEARLY_LIST) { // list the choices and stop
      for (const c of [...tiers[0], ...tiers[1], ...tiers[2]]) console.log(c.tier, c.word, c.writer.slice(4), c.chosen.map((x) => (x.m ? (x.m.readAs || '?').toUpperCase() : x.letter)).join(''), 'bentOk', c.bentOk + '/' + c.mis.length, 'move', pct(c.sumMove));
      return;
    }
    const picked = [];
    for (const fw of FIXED_WORDS) {
      const c = candidates.find((x) => x.word === fw.word && x.writer === fw.writer);
      if (!c) fail('required example "' + fw.word + '" by ' + fw.writer + ' no longer qualifies: no repaired misread found for that writer and word under the current rules');
if (c.tier > 2 || c.bentOk !== c.mis.length) fail('required example "' + fw.word + '" by ' + fw.writer + ' no longer qualifies (tier ' + c.tier + ', judges read ' + c.bentOk + ' of ' + c.mis.length + ' bent letters)');
      if (c.mis.length < 2 || c.mis.length > 4) fail('required example "' + fw.word + '" by ' + fw.writer + ' has ' + c.mis.length + ' misreads, outside 2 to 4');
      picked.push(c);
    }

    const clear = {};
    let clearRelaxed = 0;
    for (const L of 'abcdefghijklmnopqrstuvwxyz') {
      const list = (byLabel.get(L) || []).slice(0, CLEAR_TOP);
      let best = null, bestJudged = null;
      for (const x of list) {
        if (!okJudged(jres, clearIdx.get(x.id), L)) { if (!best) best = x; continue; }
        if (!bestJudged) bestJudged = x;
      }
      if (bestJudged) clear[L] = { writer: bestJudged.writer, strokes: bestJudged.strokes };
      else if (best) { clear[L] = { writer: best.writer, strokes: best.strokes }; clearRelaxed++; }
    }

    const report = (c, label) => {
      const parts = c.chosen.map((x) => {
        if (!x.m) return x.letter;
        return x.letter + '>' + (x.m.readAs || '?') + ' ' + pct(x.m.dMax) + (x.m.judgedMis ? '' : ' (one judge read it right)') + (x.m.bentOk ? '' : ' (bent judges differ)');
      });
      console.log('make-samples: ' + label + ' "' + c.word + '" writer ' + c.writer + ' tier ' + c.tier + ' misreads ' + c.mis.length + '/4 effFill ' + c.effFill.toFixed(2) + ': ' + parts.join(' | ') +
        ' | judges original: ' + c.mis.map((m) => m.label + '>' + (m.readAs || '?') + ' seen ' + m.jSvm + '/' + m.jTrees).join(' ') +
        ' | judges bent: ' + c.mis.map((m) => m.label + ' seen ' + m.bentSvm + '/' + m.bentTrees).join(' ') + ' | move total ' + pct(c.sumMove));
    };
    console.log('make-samples: word list ' + words.length + ' words, ' + writers.length + ' test writers, ' + repairBy.size + ' small ok repairs under okP=' + OK_P + ', ' + candidates.length + ' writer/word pairs with at least one repaired misread');
    console.log('make-samples: tiers: strict=' + tiers[0].length + ' strict-minus-correct-judge=' + tiers[1].length + ' relaxed-judge=' + tiers[2].length + ' one-misread=' + tiers[3].length);
    for (const c of picked) report(c, 'pick');
    console.log('make-samples: canvas by ' + MUST_INCLUDE.writer + ': ' + (must ? ('present, tier ' + must.tier + ', misreads ' + must.mis.length + ', effFill ' + must.effFill.toFixed(2) + (mustQualifies ? ' (qualifies; in top ' + TOP_CANDIDATES + ')' : ' (does not qualify for the shortlist)')) : 'not a candidate under the current rules'));
    for (const c of top) report(c, 'candidate');
    console.log('make-samples: clear letters ' + Object.keys(clear).length + '/26, relaxed ' + clearRelaxed + (clearRelaxed ? ' (no judged-correct sample found)' : ''));

    const outWords = picked.map((c) => {
      const wordDoc = { word: c.word, writer: c.writer, letters: c.lined.letters, baseline: 0, xh: c.lined.xh };
      return wordDoc;
    });
    const doc = { credit: CREDIT, note: CREDIT, words: outWords, clear };
    const header = '// Generated by test/make-samples.mjs from ml/tst.json, ml/repairs.json and ml/reader.json. Do not edit by hand.\n' +
      '// Letter examples: UJI Pen Characters v2 (CC BY 4.0), test writers the reader never trained on. Lined up per word (common scale, letters shifted onto one baseline).\n';
    fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
    fs.writeFileSync(OUT_PATH, header + 'globalThis.NEARLY_SAMPLES = ' + JSON.stringify(doc) + ';\n');
    console.log('make-samples: wrote ' + OUT_PATH + ' (' + outWords.length + ' words, ' + Object.keys(clear).length + ' clear letters, ' + fs.statSync(OUT_PATH).size + ' bytes); skipped stale repairs ' + stale + ', repairs not ok at okP=' + OK_P + ' ' + notOk + ', moves over 15% ' + big);
    fs.mkdirSync(path.dirname(DOC_PATH), { recursive: true });
    fs.writeFileSync(DOC_PATH, renderCandidatesHtml(top));
    console.log('make-samples: wrote ' + DOC_PATH + ' (' + top.length + ' candidates)');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function okJudged(jres, idx, L) {
  const j = jres['c|' + idx];
  return !!(j && j.svm === L && j.extra_trees === L);
}

main().catch((err) => fail(err && err.stack ? err.stack : String(err)));
