import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, open, readFile, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// 此處為唯一程式版號來源；資料版本另外由完整輸入與範本的雜湊識別。
const APP_VERSION = '0.1.1';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUTPUT = path.join(ROOT, 'dist');
const COLUMNS = ['UserNo', 'CName', 'EName', 'Email', 'UserPhone', 'Office', 'DeptNo', 'DeptCName'];
const MAX_INPUT_BYTES = 25 * 1024 * 1024;
const MAX_CONTACTS = 200000;

/** 以不含資料值的訊息回報操作錯誤，避免員工資訊出現在終端紀錄。 */
class BuildError extends Error {}

/** 確認檔案位於專案內，逐層拒絕符號連結，避免讀寫到意外的外部位置。 */
async function checkPath(target) {
  const relative = path.relative(ROOT, target);
  if (!relative || relative.startsWith(`..${path.sep}`) || relative === '..' || path.isAbsolute(relative)) {
    throw new BuildError('檔案必須位於本專案目錄內。');
  }
  let current = ROOT;
  for (const segment of relative.split(path.sep)) {
    current = path.join(current, segment);
    try {
      if ((await lstat(current)).isSymbolicLink()) throw new BuildError('不接受符號連結或目錄接合點。');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
}

/** 僅讀取一般檔案並限制大小；使用嚴格 UTF-8，避免 Big5 被無聲解碼成錯字。 */
async function readInput(input) {
  await checkPath(input);
  const stat = await lstat(input);
  if (!stat.isFile() || stat.size > MAX_INPUT_BYTES) throw new BuildError('TXT 必須是 25 MiB 以內的一般檔案。');
  const bytes = await readFile(input);
  if (bytes.length > MAX_INPUT_BYTES) throw new BuildError('TXT 超過 25 MiB 上限。');
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^\uFEFF/, '');
  } catch {
    throw new BuildError('TXT 不是有效的 UTF-8，請先以 UTF-8 另存新檔。');
  }
}

/** 解析 Tab 分隔固定欄位，不猜測逗號或自動轉換資料，錯誤僅回報行號與欄位名稱。 */
function parseContacts(text) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  if (lines[0] !== COLUMNS.join('\t')) throw new BuildError('第一列欄名或順序不符，請參照 samples/employees.example.txt。');
  const contacts = [];
  const ids = new Set();
  const departments = new Map();
  for (let index = 1; index < lines.length; index += 1) {
    if (lines[index].trim() === '') continue;
    const fields = lines[index].split('\t').map(value => value.trim());
    if (fields.length !== COLUMNS.length) throw new BuildError(`第 ${index + 1} 行必須有 8 欄，以 Tab 分隔，空欄也須保留。`);
    const contact = Object.fromEntries(COLUMNS.map((column, i) => [column, fields[i]]));
    for (const column of COLUMNS) {
      if (contact[column].length > 512 || /[\u0000-\u001f\u007f]/u.test(contact[column])) {
        throw new BuildError(`第 ${index + 1} 行的 ${column} 過長或含有控制字元。`);
      }
    }
    if (!contact.UserNo || (!contact.CName && !contact.EName)) throw new BuildError(`第 ${index + 1} 行必須有 UserNo，以及至少一種姓名。`);
    const id = contact.UserNo.toLocaleLowerCase('en-US');
    if (ids.has(id)) throw new BuildError(`第 ${index + 1} 行的 UserNo 重複。`);
    ids.add(id);
    if (contact.Email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(contact.Email)) {
      throw new BuildError(`第 ${index + 1} 行的 Email 格式不符；每欄限一個地址，也可留空。`);
    }
    if (contact.DeptNo) {
      if (departments.has(contact.DeptNo) && departments.get(contact.DeptNo) !== contact.DeptCName) {
        throw new BuildError(`第 ${index + 1} 行的 DeptNo 與部門名稱對應不一致。`);
      }
      departments.set(contact.DeptNo, contact.DeptCName);
    }
    contacts.push(contact);
    if (contacts.length > MAX_CONTACTS) throw new BuildError('聯絡人超過 200,000 筆上限。');
  }
  return contacts;
}

/** 將 JSON 安全嵌入 script 資料區塊，阻止姓名等欄位提前結束標籤。 */
function inlineJson(value) {
  return JSON.stringify(value).replace(/[<>&\u2028\u2029]/gu, character => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

/** 只替換已知佔位符，使用函式回傳值，避免資料中的 $& 等字元被當成替換語法。 */
function fill(template, values) {
  return template.replace(/\{\{([A-Z_]+)\}\}/g, (match, key) => {
    if (!Object.hasOwn(values, key)) throw new BuildError(`範本存在未定義佔位符：${key}。`);
    return values[key];
  });
}

/** 對固定輸出逐檔使用暫存檔與 rename，避免讀者取得寫入到一半的 HTML。 */
async function writeOutput(name, content) {
  const destination = path.join(OUTPUT, name);
  await checkPath(destination);
  const temporary = path.join(OUTPUT, `.build-${randomUUID()}.tmp`);
  try {
    await open(temporary, 'wx').then(async handle => {
      try { await handle.writeFile(content); } finally { await handle.close(); }
    });
    await rename(temporary, destination);
  } finally {
    await unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; });
  }
}

/** 先完成所有讀取、驗證與組版，再碰輸出；index.html 最後寫入作為新版入口。 */
async function build() {
  if (Number(process.versions.node.split('.')[0]) < 22) throw new BuildError('需要 Node.js 22 以上，不會自動安裝套件。');
  const args = process.argv.slice(2);
  if (args.length !== 2 || args[0] !== '--input') throw new BuildError('用法：node tools/build-directory.mjs --input employees.txt');
  const input = path.resolve(process.cwd(), args[1]);
  if (path.extname(input).toLowerCase() !== '.txt' || /password|帳密|密碼/i.test(path.basename(input))) {
    throw new BuildError('請選擇員工 TXT，不能使用憑證或密碼檔案。');
  }
  const demo = input === path.join(ROOT, 'samples', 'employees.example.txt');
  const allowedInput = input === path.join(ROOT, 'employees.txt') || input.startsWith(path.join(ROOT, 'data') + path.sep) || demo;
  if (!allowedInput) throw new BuildError('請將 TXT 放在專案的 employees.txt 或 data/ 內，避免真實名單意外提交 Git。');
  const contacts = parseContacts(await readInput(input));
  const names = ['templates/index.html', 'templates/sw.js', 'templates/manifest.webmanifest', 'resources/zh-TW.json', 'resources/en-US.json', 'assets/icon-192.png', 'assets/icon-512.png'];
  const sources = [];
  for (const name of names) {
    const filename = path.join(ROOT, name);
    await checkPath(filename);
    sources.push(await readFile(filename));
  }
  const [indexTemplate, worker, manifestTemplate] = sources.slice(0, 3).map(buffer => buffer.toString('utf8'));
  const zh = JSON.parse(sources[3]);
  const en = JSON.parse(sources[4]);
  const keys = Object.keys(zh).sort();
  if (JSON.stringify(keys) !== JSON.stringify(Object.keys(en).sort()) || keys.some(key => typeof zh[key] !== 'string' || typeof en[key] !== 'string')) {
    throw new BuildError('繁體中文與英文資源 Key 不一致，或文字不是字串。');
  }
  const hash = createHash('sha256').update(APP_VERSION).update(JSON.stringify(contacts)).update(String(demo));
  for (const source of sources) hash.update(source);
  const release = hash.digest('hex').slice(0, 24);
  const snapshot = { version: APP_VERSION, release, builtAt: new Date().toISOString(), demo, contacts };
  let html = fill(indexTemplate, {
    RELEASE: release,
    SNAPSHOT: inlineJson(snapshot),
    MESSAGES: inlineJson({ 'zh-TW': zh, 'en-US': en }),
    TITLE: zh.Directory_Title,
    NOSCRIPT: zh.Directory_NoScript,
    LOAD_FAILED: zh.Directory_LoadFailed,
    ICON: sources[5].toString('base64'),
    CSP: '__DIRECTORY_CSP__'
  });
  // 固定 HTML 的可執行程式與樣式使用 CSP 雜湊，不允許任意 inline script 或第三方連線。
  const digest = value => `'sha256-${createHash('sha256').update(value).digest('base64')}'`;
  const scripts = [...html.matchAll(/<script(?: [^>]*)?>([\s\S]*?)<\/script>/g)].map(match => digest(match[1]));
  const styles = [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)].map(match => digest(match[1]));
  const csp = `default-src 'none'; script-src ${scripts.join(' ')}; style-src ${styles.join(' ')}; img-src 'self' data:; manifest-src 'self'; worker-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; object-src 'none'`;
  html = html.replace('__DIRECTORY_CSP__', () => csp);
  if (Buffer.byteLength(html, 'utf8') > 50 * 1024 * 1024) throw new BuildError('產出的網頁超過離線快照 50 MiB 上限，請減少資料量。');
  const manifest = fill(manifestTemplate, { NAME: zh.Directory_Title, DESCRIPTION: zh.Directory_Snapshot });
  JSON.parse(manifest);

  await checkPath(OUTPUT);
  await mkdir(OUTPUT, { recursive: true });
  const lockPath = path.join(OUTPUT, '.build.lock');
  let lock;
  try {
    lock = await open(lockPath, 'wx');
  } catch (error) {
    if (error.code === 'EEXIST') throw new BuildError('另一個產生程序正在執行，或存在未清除的 dist/.build.lock；請先確認沒有程序執行。');
    throw error;
  }
  try {
    await writeOutput('icon-192.png', sources[5]);
    await writeOutput('icon-512.png', sources[6]);
    await writeOutput('manifest.webmanifest', manifest);
    await writeOutput('sw.js', worker);
    await writeOutput('index.html', html);
  } finally {
    await lock.close();
    await unlink(lockPath);
  }
  console.log(`產生成功：${contacts.length} 筆；程式 ${APP_VERSION}；資料版本 ${release}。`);
  console.log('輸出：dist/。請完整發布至公司核准且限制員工存取的 HTTPS 網站。');
  console.log(demo ? '本次為虛構示範名單。' : '輸出含員工資料，請勿提交 Git 或上傳公開空間。');
}

try {
  await build();
} catch (error) {
  // 不印出系統例外、輸入內容或完整路徑，避免終端紀錄包含個資。
  console.error(error instanceof BuildError ? `產生失敗：${error.message}` : `產生失敗：檔案存取或組版發生錯誤（${error.code || 'BUILD_ERROR'}），請檢查檔案、權限與範本。`);
  process.exitCode = 1;
}
