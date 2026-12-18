import test from "node:test";
import assert from "node:assert/strict";
import { searchIcons } from "../iconSearch.js";
import { materialCommunityIconNames } from "../data/materialCommunityIconNames.js";
import { materialCommunityIconSearchTerms } from "../data/materialCommunityIconSearchTerms.js";

test("search finds icons without metadata and matches beyond the initial page", () => {
  assert.ok(searchIcons(materialCommunityIconNames, materialCommunityIconSearchTerms, "alien").includes("alien"));
  assert.ok(materialCommunityIconNames.indexOf("zodiac-virgo") > 120);
  assert.ok(searchIcons(materialCommunityIconNames, materialCommunityIconSearchTerms, "zodiac-virgo").includes("zodiac-virgo"));
});

test("search ranks exact and prefix names before matching metadata", () => {
  const names = ["apple-tree", "fruit", "apple", "pineapple"];
  assert.deepEqual(searchIcons(names, { fruit: ["apple"] }, " APPLE "), ["apple", "apple-tree", "fruit", "pineapple"]);
});
