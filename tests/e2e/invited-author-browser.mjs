import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";

const origin = "http://localhost:4398";
assert.equal((await fetch("http://127.0.0.1:4399/health").then(r => r.json())).fixture, true);
const browser = await chromium.launch({ channel: process.env.BROWSER_TEST_CHANNEL || "msedge" });
try {
  const context = await browser.newContext();
  const page = await context.newPage();
  const token = "original-tab-fixture-token";
  const destination = "/team/accept";
  const paths = [];
  context.on("request", request => paths.push(request.url()));
  await page.goto(origin + destination + "#token=" + token);
  await page.getByRole("link", { name: "Sign in to continue" }).click();

  const signup = page.getByRole("link", { name: "Create an account", exact: true });
  await expect(signup).toHaveAttribute("href", "/signup?next=%2Fteam%2Faccept");
  await page.getByRole("link", { name: "Forgot?" }).click();
  await page.getByRole("link", { name: "Sign in", exact: true }).last().click();
  await signup.click();
  await page.getByLabel("Name", { exact: true }).fill("Invited author");
  await page.getByLabel("Email", { exact: true }).fill("author@example.test");
  await page.getByLabel("Password", { exact: true }).fill("fixture-password");
  await page.getByRole("button", { name: "Create account", exact: true }).click();
  await expect(page.getByRole("link", { name: "Continue to your invitation" })).toHaveAttribute("href", destination);

  // Signing in in a second tab establishes the session while the invitation
  // capability remains in the first tab. Email callbacks are covered by auth.test.ts.
  const otherTab = await context.newPage();
  await otherTab.goto(origin + "/login?next=%2Fteam%2Faccept");
  await otherTab.getByLabel("Email").fill("author@example.test");
  await otherTab.getByLabel("Password", { exact: true }).fill("fixture-password");
  await otherTab.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(otherTab.getByText(/Open the original invitation link again/)).toBeVisible();
  await page.getByRole("link", { name: "Continue to your invitation" }).click();
  await expect(page.getByRole("button", { name: "Accept and join workspace" })).toBeEnabled();
  assert.equal(await page.evaluate(() => sessionStorage.getItem("bookworm:invitationToken")), token);
  assert.ok(paths.every(url => !url.includes(token)), "Invitation token leaked into a request URL");
  console.log("PASS invited author switches auth forms, confirms in another tab and can accept in the original tab.");
} finally {
  await browser.close();
}
