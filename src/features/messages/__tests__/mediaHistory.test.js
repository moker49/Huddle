import test from "node:test";
import assert from "node:assert/strict";
import { mediaHistoryChanges } from "../mediaHistory.js";

const photo = {id:"m",body:"",attachments:[{type:"photo",id:"file1"}]};

test("media filters ignore reactions, older history and plain text",() => {
  const changes = mediaHistoryChanges();
  assert.deepEqual([...changes([photo])],[]);
  assert.deepEqual([...changes([{...photo,reactions:[{}]},{id:"b",body:"Hi",attachments:[]}])],[]);
  assert.deepEqual([...changes([{...photo,id:"earlier"},photo],true)],[]);
});

test("only affected filters refresh on a new upload, edit, deletion or expired preview",() => {
  const changes = mediaHistoryChanges();
  changes([]);
  assert.deepEqual([...changes([photo])],["gallery"]);
  assert.deepEqual([...changes([{...photo,canvas:[],canvasPreview:{id:"rendered"}}])],["gallery"]);
  assert.deepEqual([...changes([{...photo,isDeleted:true}])],["gallery"]);
  const files = {...photo,body:"https://example.com",attachments:[{type:"file",id:"a"},{type:"giphy",id:"b"}]};
  assert.deepEqual([...changes([files])].sort(),["files","gifs","links"]);
  assert.deepEqual([...changes([{...files,body:"www.example.org"}])],["links"]);
  assert.deepEqual([...changes([{...files,body:"www.example.org",attachments:[{type:"file",id:"a",expired:true},files.attachments[1]]}])],["files"]);
});
