import { pb } from "../services/pocketbase.js";
import { clearLocalAppData } from "../services/localDataService.js";
import { app, button, el, form, input, report } from "./ui.js";

export function signIn(register = false, initialEmail = "") {
  const email = input("you@example.com", initialEmail, "email");
  email.ariaLabel = "Email";
  email.autocomplete = "username";
  const password = input(register ? "At least 8 characters" : "Password", "", "password");
  password.ariaLabel = "Password";
  password.autocomplete = register ? "new-password" : "current-password";
  password.minLength = 8;
  const repeat = input("Repeat password", "", "password");
  repeat.ariaLabel = "Confirm password";
  repeat.autocomplete = "new-password";
  email.required = password.required = repeat.required = true;
  const fields = form(
    register ? "Create account" : "Sign in",
    async () => {
      const address = email.value.trim();
      if (register && repeat.value !== password.value) throw Error("Passwords do not match.");
      try {
        if (register)
          await pb.collection("users").create({
            email: address,
            password: password.value,
            passwordConfirm: repeat.value,
          });
        await pb.collection("users").authWithPassword(address, password.value);
      } catch (error) {
        if (!error.status)
          throw Error("Cannot reach PocketBase. Check that the server is running.");
        if (error.status === 429) throw Error("Too many attempts. Please try again later.");
        throw Error(
          register
            ? "Could not register. Check the email and password, or try signing in."
            : "Email or password is incorrect.",
        );
      }
    },
    el("label", "", "Email", email),
    el("label", "", "Password", password),
    register ? el("label", "", "Confirm password", repeat) : null,
  );
  const toggle = button(register ? "Already have an account? Sign in" : "Create an account", () => {
    report();
    signIn(!register, email.value);
  });
  const clear = button("Clear local storage", async () => {
    if (confirm("Clear Huddle data and drafts from this browser?")) await clearLocalAppData();
  });
  const logo = el("img", "brand");
  logo.src = "/huddle.svg";
  logo.alt = "";
  app.replaceChildren(
    el(
      "section",
      "signin stack",
      logo,
      el("h1", "", register ? "Join Huddle" : "Sign in to Huddle"),
      fields,
      toggle,
      clear,
    ),
  );
}
