// 실행: node test-clean.js
const assert = require("assert");
const { cleanSteamBBCode, truncateAtLine } = require("./monitor");

const input =
  '[h2]Weapons[/h2][carousel][img src="{STEAM_CLAN_IMAGE}/1/a.png"][/img][/carousel]' +
  "[list][*][p][b]M14 [/b]\\[.308 Win] - Rifle.[/p][/*][/list]" +
  '[p]See [url="https://example.com"]here[/url][/p][previewyoutube="abc;full"][/previewyoutube]';

assert.strictEqual(cleanSteamBBCode(input), "Weapons\n• M14 [.308 Win] - Rifle.\n\nSee here");
assert.deepStrictEqual(truncateAtLine("aaa\nbbb\nccc", 9), { text: "aaa\nbbb", cut: true });
assert.deepStrictEqual(truncateAtLine("aaa", 9), { text: "aaa", cut: false });
console.log("ok");
