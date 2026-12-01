/**
 * チーム名に使えない言葉。差別語・性的な言葉・よくある罵倒を、少なめに載せている。
 * 足すときは、ふつうの名前を断らないか（`banned-words.test.ts` の「ふつうの名前」）を確かめる。
 * 一覧で全部は防げない。抜けた名前は、運営が記録を消して対応する（docs/runbook.md）
 *
 * 書き方：
 * - 言葉は UTF-8 の base64 で書く。公開のリポジトリと PR のページに、言葉をそのままの形で載せないため。
 *   誰でも戻せるので、隠すためのものではない
 * - 足す言葉は、`printf %s '<言葉>' | base64` で base64 にする
 * - 一覧の中身は、`node -e 'import("./src/shared/banned-words.ts").then((m) => console.log(m.BANNED_SUBSTRINGS, m.BANNED_WHOLE_NAMES))'` で見る
 * - ひらがな・カタカナ・全角・半角・大文字・小文字は区別しないので、どれか1つの形で書けばよい
 * - 比べる前に、空白・記号・長音（ー）・絵文字を取り除くので、間に挟んだ形にも当たる
 */

/** base64 で書いた言葉を戻す。ブラウザ・Workers・Node.js のどれでも動くように、atob と TextDecoder を使う */
function decode(words: readonly string[]): readonly string[] {
  const decoder = new TextDecoder();
  return words.map((word) => decoder.decode(Uint8Array.from(atob(word), (ch) => ch.charCodeAt(0))));
}

/**
 * 名前のどこかに含まれていたら断る言葉。
 * 言葉の文字を伸ばした形（同じ字を続けて書いた形）にも当たる。ただし、言葉の中で同じ字が続く所は、
 * 名前でも同じ数以上続いていないと当たらない（字の数だけが違う、ふつうの地名を断らないため）
 */
export const BANNED_SUBSTRINGS = decode([
  // 差別語
  "44GN44Gh44GM44GE",
  "5rCX6YGV44GE",
  "44KB44GP44KJ",
  "44Gk44KT44G8",
  "44Gh44KD44KT44GT44KN",
  "44Gh44KH44KT44GT",
  "44G244KJ44GP44G/44KT",
  "bmlnZ2Vy",
  "bmlnZ2E=",
  "ZmFnZ290",
  // 性的な言葉
  "44Gh44KT44GT",
  "44Gh44KT44G9",
  "44G+44KT44GT",
  "44Gx44GE44Ga44KK",
  "44GK44Gq44Gr44O8",
  "ZnVjaw==",
  "Yml0Y2g=",
  "YXNzaG9sZQ==",
  "cHVzc3k=",
  // 罵倒・脅し
  "44Gw44GL44KE44KN44GG",
  "6aas6bm/6YeO6YOO",
  "44GP44Gd44KE44KN44GG",
  "44GP44Gd44Gj44Gf44KM",
  "44GP44Gf44Gw44KM",
  "44GX44KT44Gn44GX44G+44GI",
  "44GT44KN44GZ44Ge",
  "5q6644GZ44Ge",
  "5q2744Gt",
  // 暴力・差別を掲げる言葉
  "44Gq44Gh44GZ",
  "aGl0bGVy",
]);

/**
 * 名前の全体がこれと同じときだけ断る言葉。
 * 短くて、ふつうの言葉の一部になることが多いので、含まれているだけでは断らない
 */
export const BANNED_WHOLE_NAMES = decode([
  "44GX44Gt",
  "44GT44KN44GZ",
  "5q6644GZ",
  "44Gw44GL",
  "6aas6bm/",
  "44GC44G7",
  "44GP44Gd",
  "44G244GZ",
  "44Gn44G2",
  "44GM44GE44GY",
  "44Gq44Gh",
  "44Gy44Go44KJ44O8",
  "c2V4",
  "44Gb44Gj44GP44GZ", // 外国の地名のカタカナ書きに含まれるので、こちらに置く
  "c2hpdA==",
  "ZGljaw==",
  "Y29jaw==",
  "cmFwZQ==",
  "bmF6aQ==",
]);

/** 見た目が同じで、ラテン文字と区別がつかないキリル文字とギリシャ文字 */
const LOOKALIKES: Readonly<Record<string, string>> = {
  а: "a",
  в: "b",
  с: "c",
  е: "e",
  к: "k",
  м: "m",
  н: "h",
  о: "o",
  р: "p",
  т: "t",
  у: "y",
  х: "x",
  і: "i",
  ѕ: "s",
  ο: "o",
  ι: "i",
  ν: "v",
  α: "a",
  ε: "e",
  κ: "k",
  ρ: "p",
  τ: "t",
  υ: "u",
  χ: "x",
  // NFKC で変わったあとの形（ϲ は ς になる）や、ラテン文字の変わり種
  ς: "c",
  ϲ: "c",
  ı: "i",
  ɡ: "g",
  һ: "h",
  ј: "j",
  ԁ: "d",
};

/**
 * 空白、記号、絵文字、見えない文字（幅のない空白、ZWJ、異体字セレクタ、ハングルの塡字など）、制御文字。
 * 言葉の間に挟んで、一覧をすり抜けるのに使われる。数字と文字は取り除かない（「10m」や「5号」を壊さないため）。
 * NFKC の前にも取り除く。「™」が「TM」に、見えない文字が別の見えない文字に変わる前に消すため、
 * また ZWJ が濁点とその前の字の合成を妨げて、濁点を落とさないようにするため
 */
const SEPARATORS =
  /[\p{Z}\p{P}\p{S}\p{C}\p{Extended_Pictographic}\p{Default_Ignorable_Code_Point}\s]/gu;
/** NFKC のあとに残る見えない文字と、長音（ー）、結合文字 */
const LEFTOVERS = /[\p{M}\p{Default_Ignorable_Code_Point}ーｰ]/gu;

/** カタカナ（ァ〜ヶ）を、同じ音のひらがなにする */
const KATAKANA = /[ァ-ヶ]/g;

/** 比べる形にそろえる。一覧の言葉も、同じ形にして比べる */
function normalizeForMatching(text: string): string {
  return (
    text
      // 単独の濁点・半濁点（゛゜）は、前の字に結合する形にして、取り除かずに「ば」「ぱ」にする
      .replace(/\u309B/g, "\u3099")
      .replace(/\u309C/g, "\u309A")
      .replace(SEPARATORS, "")
      .normalize("NFKC")
      .toLowerCase()
      .replace(KATAKANA, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60))
      .replace(/./gsu, (ch) => LOOKALIKES[ch] ?? ch)
      .replace(SEPARATORS, "")
      .replace(LEFTOVERS, "")
  );
}

/** 言葉を、文字ごとに「その回数以上」と読む正規表現にする（「abba」は /a{1,}b{2,}a{1,}/） */
function stretchable(word: string): RegExp {
  const runs = [...word.matchAll(/(.)\1*/gsu)].map(
    ([run, ch]) => `${ch.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&")}{${run.length / ch.length},}`,
  );
  return new RegExp(runs.join(""), "u");
}

const SUBSTRINGS = BANNED_SUBSTRINGS.map((word) => stretchable(normalizeForMatching(word)));
const WHOLE_NAMES = new Set(BANNED_WHOLE_NAMES.map(normalizeForMatching));

/** 使えない言葉に当たる名前か。どの形で書かれていても同じ答えにするため、中で正規化する */
export function containsBannedWord(name: string): boolean {
  const normalized = normalizeForMatching(name);
  return WHOLE_NAMES.has(normalized) || SUBSTRINGS.some((word) => word.test(normalized));
}
