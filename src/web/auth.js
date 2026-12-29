import { pb } from "../services/pocketbase.js";
import { app, button, el, form, input, labeledField, report } from "./ui.js";

const inviteKey = "huddle-registration-invite";
const fragment = new URLSearchParams(location.hash.slice(1));
if (fragment.has("invite")) {
  sessionStorage.setItem(inviteKey, fragment.get("invite"));
  history.replaceState(history.state, "", location.pathname + location.search);
}

export function clearInvitation() {
  sessionStorage.removeItem(inviteKey);
}

export function signIn(register = Boolean(sessionStorage.getItem(inviteKey)), initialPhone = "") {
  const phone = input("Phone number", initialPhone, "tel");
  phone.ariaLabel = "Phone number";
  phone.autocomplete = "tel";
  phone.inputMode = "numeric";
  phone.pattern = "[0-9]+";
  phone.required = true;
  const name = input("Display name");
  name.required = true;
  const password = input(register ? "At least 8 characters" : "Password", "", "password");
  password.ariaLabel = "Password";
  password.autocomplete = register ? "new-password" : "current-password";
  password.minLength = 8;
  password.required = true;
  const repeat = input("Repeat password", "", "password");
  repeat.ariaLabel = "Confirm password";
  repeat.autocomplete = "new-password";
  repeat.required = true;
  const fields = form(
    register ? "Create account" : "Sign in",
    async () => {
      const number = "#" + phone.value;
      if (register && repeat.value !== password.value) throw Error("Passwords do not match.");
      try {
        if (register) {
          await pb.send("/api/register", {
            method: "POST",
            body: {
              phone: number,
              displayName: name.value,
              password: password.value,
              passwordConfirm: repeat.value,
              token: sessionStorage.getItem(inviteKey) || "",
            },
          });
        }
        await pb.collection("users").authWithPassword(number, password.value);
        if (register) sessionStorage.removeItem(inviteKey);
      } catch (error) {
        if (!error.status)
          throw Error("Cannot reach PocketBase. Check that the server is running.");
        if (error.status === 429) throw Error("Too many attempts. Please try again later.");
        throw Error(
          register
            ? "Could not register. Check your details and registration link."
            : "Phone number or password is incorrect.",
        );
      }
    },
    register ? labeledField("Display name", name) : null,
    labeledField("Phone number", phone),
    labeledField("Password", password),
    register ? labeledField("Confirm password", repeat) : null,
  );
  const toggle = register
    ? button("Already have an account? Sign in", () => {
        clearInvitation();
        report();
        signIn(false, phone.value);
      })
    : null;
  const logo = el("img", "brand");
  logo.src = "/huddle.svg";
  logo.alt = "";
  app.replaceChildren(
    el(
      "section",
      register ? "signin stack" : "signin stack login",
      logo,
      el("h1", "", register ? "Join Huddle" : "Sign in to Huddle"),
      fields,
      toggle,
    ),
  );
}
