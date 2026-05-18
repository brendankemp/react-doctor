import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { getDiffInfo } from "@react-doctor/core";

const tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "react-doctor-diff-test-"));

afterAll(() => {
  fs.rmSync(tempDirectory, { recursive: true, force: true });
});

const git = (cwd: string, args: string[]): string => {
  const result = spawnSync("git", args, { cwd, encoding: "utf-8" });
  if (result.error || result.status !== 0) {
    throw new Error(
      `git ${args.join(" ")} failed (status ${result.status}): ${result.stderr.toString()}`,
    );
  }
  return result.stdout.toString().trim();
};

const initRepo = (label: string): string => {
  const repo = path.join(tempDirectory, label);
  fs.mkdirSync(repo, { recursive: true });
  // -b main keeps the test independent of the system's init.defaultBranch.
  git(repo, ["init", "-b", "main"]);
  git(repo, ["config", "user.email", "test@example.com"]);
  git(repo, ["config", "user.name", "Test"]);
  git(repo, ["config", "commit.gpgsign", "false"]);
  return repo;
};

const writeAndCommit = (repo: string, file: string, content: string, message: string): void => {
  const fullPath = path.join(repo, file);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, content);
  git(repo, ["add", file]);
  git(repo, ["commit", "-m", message]);
};

describe("getDiffInfo", () => {
  describe("detached HEAD", () => {
    let repo: string;

    beforeAll(() => {
      // Build a repo that mirrors what actions/checkout produces on a
      // `pull_request` event: a feature commit reachable from HEAD, the base
      // branch present, and HEAD detached.
      repo = initRepo("detached-head");
      writeAndCommit(repo, "src/base.tsx", "export const base = 1\n", "base");
      git(repo, ["checkout", "-b", "feature"]);
      writeAndCommit(repo, "src/feature.tsx", "export const feat = 2\n", "feature work");
      const featureSha = git(repo, ["rev-parse", "HEAD"]);
      git(repo, ["checkout", "main"]);
      // Detach HEAD on the feature commit — same shape as `refs/pull/N/merge`
      // for our purposes (a reachable commit ahead of `main`, no branch).
      git(repo, ["checkout", featureSha]);
    });

    it("computes diff against an explicit base", () => {
      const info = getDiffInfo(repo, "main");
      expect(info).not.toBeNull();
      expect(info?.currentBranch).toBeNull();
      expect(info?.baseBranch).toBe("main");
      expect(info?.changedFiles).toEqual(["src/feature.tsx"]);
      expect(info?.isCurrentChanges).toBeUndefined();
    });

    it("returns null when no explicit base is passed (auto-detect needs branch context)", () => {
      expect(getDiffInfo(repo)).toBeNull();
    });
  });

  describe("attached HEAD", () => {
    it("computes diff against an explicit base and reports the branch name", () => {
      const repo = initRepo("attached-feature");
      writeAndCommit(repo, "src/base.tsx", "export const base = 1\n", "base");
      git(repo, ["checkout", "-b", "feature"]);
      writeAndCommit(repo, "src/feature.tsx", "export const feat = 2\n", "feature work");

      const info = getDiffInfo(repo, "main");
      expect(info).not.toBeNull();
      expect(info?.currentBranch).toBe("feature");
      expect(info?.baseBranch).toBe("main");
      expect(info?.changedFiles).toEqual(["src/feature.tsx"]);
    });

    it("falls through to uncommitted changes when checked out on the base branch", () => {
      const repo = initRepo("on-base-branch");
      writeAndCommit(repo, "src/base.tsx", "export const base = 1\n", "base");
      fs.writeFileSync(path.join(repo, "src/scratch.tsx"), "export const scratch = 3\n");
      git(repo, ["add", "src/scratch.tsx"]);

      const info = getDiffInfo(repo, "main");
      expect(info).not.toBeNull();
      expect(info?.currentBranch).toBe("main");
      expect(info?.baseBranch).toBe("main");
      expect(info?.isCurrentChanges).toBe(true);
      expect(info?.changedFiles).toEqual(["src/scratch.tsx"]);
    });
  });

  it("throws when the explicit base does not exist", () => {
    const repo = initRepo("missing-base");
    writeAndCommit(repo, "src/base.tsx", "export const base = 1\n", "base");
    git(repo, ["checkout", "-b", "feature"]);

    expect(() => getDiffInfo(repo, "does-not-exist")).toThrow(/does not exist/);
  });
});
