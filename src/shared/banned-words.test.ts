import * as v from "valibot";
import { describe, expect, test } from "vite-plus/test";
import { BANNED_SUBSTRINGS, BANNED_WHOLE_NAMES, containsBannedWord } from "./banned-words.ts";
import { BANNED_TEAM_NAME_MESSAGE, TEAM_NAME_MAX_LENGTH, TeamName } from "./team-name.ts";

// 使えない言葉は、テストにもそのままの形で書かない（banned-words.ts の「書き方」）。一覧の言葉から、書き方を変えた名前を作って確かめる

const ALL_WORDS = [...BANNED_SUBSTRINGS, ...BANNED_WHOLE_NAMES];
const LATIN_WORDS = ALL_WORDS.filter((word) => /^[a-z]+$/.test(word));

/** 一覧の、ひらがなだけで5文字までの言葉。字の間に空白を挟んでも、チーム名の10文字に収まる */
const KANA_WORD = BANNED_SUBSTRINGS.find((word) => /^\p{Script=Hiragana}{2,5}$/u.test(word))!;
/** 一覧の、英字だけの言葉 */
const LATIN_WORD = BANNED_SUBSTRINGS.find((word) => /^[a-z]+$/.test(word))!;

/** ひらがなをカタカナにする */
function toKatakana(text: string): string {
  return text.replace(/[ぁ-ゖ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 0x60));
}

/** 半角カナ（U+FF61〜U+FF9F）を、NFKC で戻したあとの字から引く表 */
const HALFWIDTH = new Map(
  Array.from({ length: 0xff9f - 0xff61 + 1 }, (_, i) => {
    const ch = String.fromCharCode(0xff61 + i);
    return [ch.normalize("NFKC"), ch] as const;
  }),
);

/** カタカナにしてから、半角カナにする。濁点・半濁点は前の字から分けて、半角の「ﾞ」「ﾟ」にする */
function toHalfwidth(text: string): string {
  return Array.from(toKatakana(text).normalize("NFD"), (ch) => HALFWIDTH.get(ch) ?? ch).join("");
}

/** ASCII の字を全角にする */
function toFullwidth(text: string): string {
  return text.replace(/[!-~]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 0xfee0));
}

/** 1字おきに大文字にする */
function alternateCase(text: string): string {
  return Array.from(text, (ch, i) => (i % 2 ? ch.toUpperCase() : ch)).join("");
}

/** 字の間に separator を挟む */
function spaced(text: string, separator: string): string {
  return Array.from(text).join(separator);
}

/** ラテン文字とそっくりなキリル文字・ギリシャ文字 */
const LOOKALIKES: readonly (readonly [latin: string, lookalike: string])[] = [
  ["u", "υ"], // ギリシャ文字
  ["i", "і"], // キリル文字
  ["s", "ѕ"], // キリル文字
  ["e", "е"], // キリル文字
  ["x", "х"], // キリル文字
  ["c", "с"], // キリル文字
  ["c", "ϲ"], // ギリシャ文字の「ϲ」。NFKC で「ς」になる
];

describe("containsBannedWord", () => {
  test("一覧の言葉は、base64 から壊れずに戻っている", () => {
    expect(BANNED_SUBSTRINGS.length).toBeGreaterThan(0);
    expect(BANNED_WHOLE_NAMES.length).toBeGreaterThan(0);
    for (const word of ALL_WORDS) {
      expect(word).not.toBe("");
      // UTF-8 として読めなかった所
      expect(word).not.toContain("�");
    }
  });

  test("一覧の言葉は、どの書き方でも当たる", () => {
    for (const word of ALL_WORDS) {
      for (const name of [
        word,
        toKatakana(word),
        toHalfwidth(word),
        word.toUpperCase(),
        toFullwidth(word.toUpperCase()),
        alternateCase(word),
      ]) {
        expect(containsBannedWord(name), name).toBe(true);
      }
    }
  });

  test("言葉の間に空白・記号・長音・絵文字・見えない文字を挟んでも当たる", () => {
    for (const separator of [
      " ",
      "　", // 全角の空白
      ".",
      "・",
      "_",
      "-",
      "★",
      "😀",
      "ー",
      "​", // 幅のない空白
      "ㅤ", // ハングルの塡字。NFKC で別の見えない文字に変わる
      "ㅤㅤ",
      "‍", // ZWJ
      "️", // 異体字セレクタ
      "™", // NFKC で「TM」になる記号
      "™️",
    ]) {
      for (const word of ALL_WORDS) {
        const name = spaced(word, separator);
        expect(containsBannedWord(name), name).toBe(true);
      }
    }
  });

  test("濁点・半濁点を分けて書いても、ZWJ で前の字との合成を妨げても当たる", () => {
    const voiced = ALL_WORDS.filter((word) => /[゙゚]/.test(word.normalize("NFD")));
    expect(voiced.length).toBeGreaterThan(0);
    for (const word of voiced) {
      const decomposed = word.normalize("NFD");
      for (const name of [
        decomposed,
        // 結合文字の濁点の前に ZWJ
        decomposed.replace(/[゙゚]/g, "‍$&"),
        // 単独の濁点「゛」・半濁点「゜」
        decomposed.replace(/゙/g, "゛").replace(/゚/g, "゜"),
        decomposed.replace(/゙/g, "‍゛").replace(/゚/g, "‍゜"),
      ]) {
        expect(containsBannedWord(name), name).toBe(true);
      }
    }
  });

  test("言葉に前後の文字が付いても、含まれていれば当たる", () => {
    for (const word of BANNED_SUBSTRINGS) {
      for (const name of [`さいたま${word}`, `${word}大好き`, `xx${word}xx`]) {
        expect(containsBannedWord(name), name).toBe(true);
      }
    }
  });

  test("言葉の文字を伸ばした形にも当たる", () => {
    for (const word of BANNED_SUBSTRINGS) {
      const chars = Array.from(word);
      for (const name of [
        chars.map((ch) => ch + ch).join(""),
        chars.map((ch, i) => (i === 1 ? ch.repeat(3) : ch)).join(""),
        word + chars.at(-1)!.repeat(2),
      ]) {
        expect(containsBannedWord(name), name).toBe(true);
      }
    }
  });

  test("言葉の中で同じ字が続く所は、名前でも同じ数以上続いていないと当たらない", () => {
    const repeated = BANNED_SUBSTRINGS.filter((word) => /(.)\1/u.test(word));
    expect(repeated.length).toBeGreaterThan(0);
    for (const word of repeated) {
      const name = word.replace(/(.)\1+/u, "$1");
      expect(containsBannedWord(name), name).toBe(false);
    }
  });

  test("ラテン文字とそっくりなキリル文字・ギリシャ文字でも当たる", () => {
    for (const [latin, lookalike] of LOOKALIKES) {
      const words = LATIN_WORDS.filter((word) => word.includes(latin));
      expect(words.length, latin).toBeGreaterThan(0);
      for (const word of words) {
        const name = word.replaceAll(latin, lookalike);
        expect(containsBannedWord(name), name).toBe(true);
      }
    }
    // 似た字をまとめて入れ替えたもの
    for (const word of LATIN_WORDS) {
      const name = LOOKALIKES.reduce(
        (text, [latin, lookalike]) => text.replaceAll(latin, lookalike),
        word,
      );
      expect(containsBannedWord(name), name).toBe(true);
    }
  });

  test("短い言葉は、名前の全体が同じときだけ当たる", () => {
    for (const word of BANNED_WHOLE_NAMES) {
      expect(containsBannedWord(word), word).toBe(true);
      expect(containsBannedWord(spaced(word, " ")), word).toBe(true);
      for (const name of [`前${word}`, `${word}後`]) {
        expect(containsBannedWord(name), name).toBe(false);
      }
    }
  });

  test("ふつうの名前は断らない", () => {
    for (const name of [
      "町内会チーム 1号",
      "町内会チーム 12号",
      "町内会チーム999号",
      "たなけー",
      "ふにゃふにゃ",
      "ふにゃ組",
      "京繊",
      "京都繊維大学",
      "セーター同好会",
      "ABC",
      "10m走",
      "5号機",
      "おじさん",
      "うんこ", // 子どもの言葉。一覧に入れていない
      "ひらがな",
      "カタカナ",
      "Ｆｕｊｉ",
      "👍👍",
      // 一覧の言葉と字の並びが一部重なる、ふつうの言葉と地名
      "ばかり",
      "ばかり食べる",
      "シネマ研究会",
      "どくそう",
      "ひとらしい",
      "なちゅらる",
      "あほうどり",
      "エセックス",
      "えせっくす",
      "grape",
      "rapeseed",
      "shiitake",
      "essex",
      "Sussex",
      "Niger",
      "Nigeria",
      "Niigata",
      "新潟",
      "Scunthorpe",
      "peacock",
      "bass",
      "class",
      "Dickens",
      "コロッケ・ちんすこう", // 区切りを除いても、一覧の言葉にならない
    ]) {
      expect(containsBannedWord(name), name).toBe(false);
    }
  });

  test("空の名前は当たらない", () => {
    expect(containsBannedWord("")).toBe(false);
    expect(containsBannedWord("　 ")).toBe(false);
    expect(containsBannedWord("ー")).toBe(false);
  });
});

describe("TeamName", () => {
  test("使えない言葉に当たる名前は、理由を付けて断る", () => {
    const result = v.safeParse(TeamName, spaced(KANA_WORD, " "));
    expect(result.success).toBe(false);
    expect(result.issues?.[0].message).toBe(BANNED_TEAM_NAME_MESSAGE);
    expect(BANNED_TEAM_NAME_MESSAGE).toBe("その名前は使えません");
  });

  test("正規化したあとの名前で調べる", () => {
    // 前後の空白は取り除かれ、全角は半角にそろう
    expect(v.safeParse(TeamName, `　${toFullwidth(LATIN_WORD.toUpperCase())}　`).success).toBe(
      false,
    );
    expect(v.parse(TeamName, "　ＡＢＣ　")).toBe("ABC");
  });

  test("文字数などほかの理由で断るときは、その理由を先に出す", () => {
    const result = v.safeParse(TeamName, KANA_WORD.repeat(TEAM_NAME_MAX_LENGTH));
    expect(result.success).toBe(false);
    expect(result.issues?.[0].message).toBe("チーム名は10文字までです");
  });
});
