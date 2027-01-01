import { pb } from "../services/pocketbase.js";
import { getConnectionDisplayName } from "../models/connectionDisplay.js";
import { el } from "./ui.js";

export function typingIndicator(topic,user,field,thread,people,signal) {
  const label = el("div","typing-indicator");
  label.setAttribute("role","status");
  const writers = new Map();
  let active = false, idle, lastSent, sending = false, desired = false;

  function draw() {
    const names = [];
    for (const [id,timer] of writers) {
      if (!topic.memberIds.includes(id)) {
        clearTimeout(timer);
        writers.delete(id);
        continue;
      }
      const person = people().get(id);
      if (person) names.push(getConnectionDisplayName(person));
    }
    const [a,b,c] = names;
    const text = !names.length ? "" : names.length === 1 ? a+" is typing…" :
      names.length === 2 ? a+" and "+b+" are typing…" :
      names.length === 3 ? a+", "+b+", and "+c+" are typing…" :
      a+", "+b+", "+c+", +"+(names.length-3)+" are typing…";
    if (label.textContent === text) return;
    const bottom = thread.scrollHeight-thread.clientHeight-thread.scrollTop <= 1;
    label.textContent = text;
    if (bottom) thread.scrollTop = thread.scrollHeight;
  }

  // Serialize changes so a slow start request cannot arrive after a stop.
  async function send(typing) {
    desired = typing;
    if (sending) return;
    sending = true;
    try {
      await pb.send("/api/huddle/typing",{method:"POST",body:{topicId:topic.id,typing},
        signal:AbortSignal.timeout(3000),keepalive:!typing});
    } catch { /* A missed update expires on its own. */ }
    finally {
      sending = false;
      if (desired !== typing) send(desired);
    }
  }
  function stop() {
    clearTimeout(idle);
    if (lastSent === undefined) return;
    lastSent = undefined;
    send(false);
  }
  function input(value) {
    if (!active || document.hidden || !value.trim()) return stop();
    const now = performance.now();
    if (lastSent === undefined || now-lastSent >= 2000) {
      lastSent = now;
      send(true);
    }
    clearTimeout(idle);
    idle = setTimeout(stop,3500);
  }
  function clear() {
    stop();
    for (const timer of writers.values()) clearTimeout(timer);
    writers.clear();
    draw();
  }
  field.addEventListener("blur",stop);
  document.addEventListener("visibilitychange",() => { if (document.hidden) clear(); },{signal});
  window.addEventListener("pagehide",clear,{signal});
  signal.addEventListener("abort",clear,{once:true});
  pb.realtime.subscribe("typing-"+topic.id,({person,typing}) => {
    if (!active || signal.aborted || document.hidden || person === user.id || !topic.memberIds.includes(person)) return;
    clearTimeout(writers.get(person));
    if (typing) writers.set(person,setTimeout(() => { writers.delete(person); draw(); },6000));
    else writers.delete(person);
    draw();
  }).then(unsubscribe => signal.aborted ? unsubscribe() : signal.addEventListener("abort",unsubscribe,{once:true}))
    .catch(() => {});
  return {label,input,stop,draw,setActive(value) { active = value; if (!active) clear(); }};
}
