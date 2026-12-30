import test from "node:test";
import assert from "node:assert/strict";
import { layerTransform, moveLayerBlock } from "../canvasSelection.js";

const layer = (id,x,y=0,scale=1) => ({id,x,y,scale,angle:0});
const pair = new Set(["a","b"]);
const close = (a,b) => assert.ok(Math.abs(a-b)<1e-8, a+" != "+b);

test("group rotation and scaling preserve relative angles, sizes and nonmembers", () => {
  const layers = [layer("a",-10),layer("locked",7),layer("b",10,0,2)];
  const [a,locked,b] = layers;
  b.angle = 0.2;
  const apply = layerTransform(layers,layers,pair,20);
  apply({dx:50});
  apply({dx:5,dy:8,factor:2,rotation:Math.PI/2});
  close(a.x,5); close(b.x,5);
  close(a.y,-12); close(b.y,28);
  close(b.angle-a.angle,0.2);
  assert.equal(a.scale,2);
  assert.equal(b.scale,4);
  assert.deepEqual(locked,layer("locked",7));
});

test("a caption rotates around its displayed position, not its saved offset", () => {
  const layers = [layer("a",0),layer("b",0)];
  layerTransform(layers,[layer("a",0,-100),layers[1]],pair,20)({rotation:Math.PI});
  close(layers[0].y,100);
  close(layers[1].y,-100);
});

test("the whole group stops together at position and scale limits", () => {
  const layers = [layer("a",20,0,0.2),layer("b",80,0,10)];
  const apply = layerTransform(layers,layers,pair,20);
  apply({factor:10,dx:4000});
  assert.deepEqual(layers,[layer("a",1928,0,0.4),layer("b",2048,0,20)]);
  apply({factor:0.01});
  assert.deepEqual(layers,[layer("a",35,0,0.1),layer("b",65,0,5)]);
});

test("moving a selection keeps stack order and preserves unselected order", () => {
  const rows = ["x","a","y","b","z"].map(id => ({id}));
  const order = (from,to) => moveLayerBlock(rows,pair,from,to).map(row=>row.id).join("");
  assert.equal(order(3,0),"abxyz");
  assert.equal(order(1,4),"xyzab");
  assert.equal(order(1,2),"xyabz");
  assert.equal(order(1,1),"xaybz");
  assert.equal(order(0,2),"ayxbz");
});

test("one layer rotates in place and an empty selection has no gesture", () => {
  const layers = [layer("a",30,50)];
  assert.equal(layerTransform(layers,layers,new Set(),20),null);
  layerTransform(layers,layers,pair,20)({rotation:Math.PI/2+0.03,snap:true});
  assert.deepEqual(layers[0],{...layer("a",30,50),angle:Math.PI/2});
});

test("horizontal flip mirrors the group, reverses rotations and leaves other layers alone", () => {
  const layers = [layer("a",-10,5),layer("locked",7),layer("b",20,10,2)];
  layers[0].angle = 0.4;
  layers[0].flipX = true;
  const flip = () => layerTransform(layers,layers,pair,20)({flip:"x"});
  flip();
  const [a,locked,b] = layers;
  assert.equal(a.x,20);
  assert.equal(a.y,5);
  assert.equal(a.angle,-0.4);
  assert.equal(a.flipX,false);
  assert.equal(b.x,-10);
  assert.equal(b.flipX,true);
  assert.equal(b.scale,2);
  assert.deepEqual(locked,layer("locked",7));
  flip();
  assert.equal(a.x,-10);
  assert.equal(a.angle,0.4);
  assert.equal(a.flipX,true);
  assert.equal(b.flipX,false);
});

test("vertical flip uses visual caption positions and preserves horizontal flips", () => {
  const layers = [layer("a",0),layer("b",0)];
  layers[0].flipX = true;
  layerTransform(layers,[layer("a",0,-100),layers[1]],pair,20)({flip:"y"});
  assert.equal(layers[0].y,100);
  assert.equal(layers[1].y,-100);
  assert.ok(layers[0].flipY && layers[1].flipY && layers[0].flipX);
});
