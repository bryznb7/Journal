import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LifeScreen } from "../features/life/life-page";
import { LifePane } from "../features/settings/settings-page";
import { lifeWeeks } from "../lib/life-weeks";

const count = (html: string, text: string | RegExp) => typeof text === "string" ? html.split(text).length - 1 : (html.match(text) ?? []).length;
const render = (birthDate: string | null, dates: string[] = [], today = "2026-12-08") => renderToStaticMarkup(createElement(LifeScreen, { state: lifeWeeks(birthDate, today, dates) }));

test("the grid says the weeks in one sentence and keys every mark in words", () => {
  const html = render("2000-01-02", ["2000-01-02", "2026-09-02", "2026-09-03"]);
  assert.ok(html.includes("You have lived 1,401 weeks. You wrote in 2 of them."));
  for (const label of ["Weeks lived", "Weeks you wrote in", "This week", "Weeks to come"]) assert.ok(html.includes(`</svg>${label}</li>`), label);
  assert.match(html, /<a class="plain[^"]*" href="\/journal\/2026-12-08">Open today’s page/);
  assert.equal(count(html, /class="(?:button-link )?primary"/g), 0);
});

test("the drawn cells are hidden from assistive technology and the year rows take one tab stop", () => {
  const html = render("2000-01-02", ["2026-09-02"]);
  assert.match(html, /<ol[^>]*aria-label="Years of your life"/);
  assert.equal(count(html, /<li data-age="\d+"/g), 37);
  assert.equal(count(html, 'tabindex="0"'), 1);
  assert.equal(count(html, 'tabindex="-1"'), 36);
  assert.match(html, /<li data-age="26" tabindex="0" aria-label="Age 26, this year, 2 January to 1 January 2027: 49 of 52 weeks lived, you wrote in 1 of them\."/);
  assert.match(html, /<li data-age="36" tabindex="-1" aria-label="Age 36, 2 January 2036 to 1 January 2037: weeks to come\."/);
  const svgs = html.match(/<svg[^>]*>/g) ?? [];
  assert.ok(svgs.length >= 41);
  for (const svg of svgs) assert.match(svg, /aria-hidden="true"/);
  for (const decade of [0, 10, 30]) assert.match(html, new RegExp(`data-age="${decade}"[^>]*><span[^>]*aria-hidden="true">${decade}</span>`));
  assert.match(html, /data-age="5"[^>]*><span[^>]*aria-hidden="true"><\/span>/);
});

test("the grid stops ten years ahead and offers the rest behind one button", () => {
  const html = render("2000-01-02", ["2026-09-02"]);
  assert.ok(!html.includes('data-age="37"'));
  assert.match(html, /<button type="button" class="secondary" aria-expanded="false">Show the years to 90<\/button>/);
});

test("the weeks written by year table lists every year lived with its numbers", () => {
  const html = render("2000-01-02", ["2000-01-02", "2026-09-02"]);
  const table = html.slice(html.indexOf("<details"), html.indexOf("</details>"));
  assert.match(table, /<summary[^>]*>.*Weeks written by year/);
  assert.ok(table.includes('<th scope="col">Weeks you wrote in</th>'));
  assert.equal(count(table, '<th scope="row">'), 27);
  assert.ok(table.includes('<th scope="row">0</th><td>2 Jan 2000 to 1 Jan 2001</td><td>52</td><td>1</td>'));
  assert.ok(table.includes('<th scope="row">26, this year</th><td>2 Jan to 1 Jan 2027</td><td>49</td><td>1</td>'));
});

test("older people get whole extra decades of rows", () => {
  const html = render("1934-03-01", [], "2026-12-08");
  assert.equal(count(html, /<li data-age="\d+"/g), 100);
  assert.match(html, /<li data-age="92" tabindex="0"/);
  assert.ok(!html.includes("Show the years to"));
});

test("without a birth date the screen explains itself and offers one way to Settings", () => {
  const html = render(null);
  assert.ok(html.includes("Add your birth date to begin"));
  assert.ok(html.includes("one row for each year of your life and one square for each week"));
  assert.equal(count(html, /class="button-link primary"/g), 1);
  assert.match(html, /<a class="button-link primary" href="\/settings#life">Add your birth date<\/a>/);
  assert.ok(!html.includes("Years of your life"));
});

test("a birth date after today or out of range asks to be checked", () => {
  const future = render("2026-12-09");
  assert.ok(future.includes("Check your birth date") && future.includes("after today"));
  assert.match(future, /href="\/settings#life">Change your birth date</);
  assert.ok(render("1900-01-01").includes("up to 120 years"));
  assert.ok(render("2001-02-29").includes("not a real date"));
});

test("the Settings pane says what the birth date is for and opens Life in weeks", () => {
  const change = async () => true;
  const set = renderToStaticMarkup(createElement(LifePane, { birthDate: "1990-04-02", ready: true, disabled: false, change }));
  assert.ok(set.includes("Life in weeks draws your life as a grid, one square for every week."));
  assert.ok(set.includes("Life in weeks counts your weeks from 2 April 1990."));
  assert.match(set, /<a class="plain" href="\/life">Open Life in weeks<svg/);
  const unset = renderToStaticMarkup(createElement(LifePane, { birthDate: null, ready: true, disabled: false, change }));
  assert.ok(unset.includes("Not set yet. Life in weeks needs it to draw your grid."));
  assert.ok(!set.includes("Home"));
});
