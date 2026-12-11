// applyTheme writes the Claude look's marks only when they change. It runs again on every hints
// write anywhere, and a same-value attribute write still makes Chrome restyle everything the theme
// rules can match. Plain objects stand in for the body and the root, as the test runner has no DOM.
import assert from "node:assert/strict";
import { applyTheme } from "./hints.js";

/** A body and root that count every write the theme makes. */
const page = () => {
  const attrs = new Map<string, string>();
  const props = new Map<string, string>();
  const writes = { attr: 0, prop: 0 };

  const body = {
    getAttribute: (name: string) => attrs.get(name) ?? null,
    setAttribute: (name: string, value: string) => {
      writes.attr += 1;
      attrs.set(name, value);
    },
  };

  const style = {
    getPropertyValue: (name: string) => props.get(name) ?? "",
    setProperty: (name: string, value: string) => {
      writes.prop += 1;
      props.set(name, value);
    },
  };

  return { doc: { body, documentElement: { style } }, writes, attrs };
};

const g: { document?: unknown } = globalThis;

const saved = g.document;

const fake = page();

g.document = fake.doc;

// The first paint writes the groups and the three colours.
applyTheme({});

assert.equal(fake.writes.attr, 1);

assert.equal(fake.writes.prop, 3);

const groups = fake.attrs.get("data-omc-theme");

// The same hints again write nothing.
applyTheme({});

assert.equal(fake.writes.attr, 1, "an unchanged group list is not written again");

assert.equal(fake.writes.prop, 3, "unchanged colours are not written again");

// A switch turned off changes the group list, and only that is written.
applyTheme({ themeRowOff: true });

assert.notEqual(fake.attrs.get("data-omc-theme"), groups);

assert.equal(fake.writes.attr, 2);

g.document = saved;

console.log("hints applyTheme ok");
