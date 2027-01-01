import { test } from "node:test";
import assert from "node:assert/strict";
import { cachedMatches, historySlice, searchPattern } from "../messageSearch.js";

test("search counts matching messages once, newest first, and can restrict hits to pins", () => {
  const rows = [
    {id:"a",body:"Board games",attachments:[{type:"file",name:"board.pdf"}]},
    {id:"b",body:"Plans?",poll:{answers:[{text:"Board games"}]}},
    {id:"c",body:"https://example.com",linkPreview:"preview"},
    {id:"d",body:"Board",isDeleted:true},
    {id:"e",body:"Board",kind:"system"},
    {id:"f",authorName:"Board",replyPreview:{body:"Board"}},
  ];
  const find = (query,pins) => cachedMatches(rows,query,pins,m => m.linkPreview && "Board ratings");
  assert.deepEqual(find("BOARD"),["c","b","a"]);
  assert.deepEqual(find("board",new Set(["a","b"])),["b","a"]);
  assert.deepEqual(find(".pdf"),["a"]);
  assert.deepEqual(find("example.com"),["c"]);
});

test("literal highlight patterns preserve punctuation and ignore case", () => {
  assert.equal(searchPattern(""),null);
  for (const value of ["a.b", "[x]", "(.*)", "c++", "$1", "\\", "%_"]) {
    assert.deepEqual(("ab "+value.toUpperCase()).match(searchPattern(value)),[value.toUpperCase()]);
  }
});

test("bounded historical slices retain complete galleries at both edges", () => {
  const rows = [{id:"a"},{id:"b"},{id:"c",galleryRoot:"b"},{id:"d"},{id:"e",galleryRoot:"d"},{id:"f"}];
  assert.deepEqual(historySlice(rows,2,4),{older:true,newer:true,rows:rows.slice(1,5)});
  assert.deepEqual(historySlice(rows,-10,50),{older:false,newer:false,rows});
});
