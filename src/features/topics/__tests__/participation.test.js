import { test } from "node:test";
import assert from "node:assert/strict";
import { compareParticipation, participationCounts } from "../participation.js";

const members = ["Anna","Ben","Cam","Dan","Ella","Fred"].map(id => ({id,displayName:id}));
const answers = {
  Anna:{status:"declined"}, Fred:{status:"going"}, Cam:{status:"declined"}, Dan:{status:"going"},
};

test("participants are grouped going, pending, declined and sorted by name within each", () => {
  const sorted = [...members].reverse().sort((a,b) => compareParticipation(answers,a,b));
  assert.deepEqual(sorted.map(member => member.id),["Dan","Fred","Ben","Ella","Anna","Cam"]);
});

test("participation only counts active members and reset returns everyone to pending", () => {
  const ids = members.slice(1).map(m => m.id);
  assert.deepEqual(participationCounts(ids,answers),{members:5,going:2,pending:2,declined:1});
  assert.deepEqual(participationCounts(ids,{}),{members:5,going:0,pending:5,declined:0});
});
