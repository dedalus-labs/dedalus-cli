"""Exercise generation across two releases in an isolated repository."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import zipfile


helper = Path("scripts/merge-generated.py").resolve()
os.environ.update(GIT_AUTHOR_NAME="test", GIT_AUTHOR_EMAIL="test@example.org",
                  GIT_COMMITTER_NAME="test", GIT_COMMITTER_EMAIL="test@example.org")


def git(*args):
    return subprocess.check_output(["git", *args], text=True).strip()


def commit(message):
    git("add", ".")
    git("commit", "-qm", message)
    return git("rev-parse", "HEAD")


def merge(incoming, error=None):
    result = subprocess.run([sys.executable, helper, "../baseline.zip", incoming, "--commit"],
                            capture_output=True, text=True)
    if error:
        assert result.returncode and error in result.stderr, result
        assert "Review commit:" not in result.stdout
        return
    assert result.returncode == 0, result
    return result.stdout.split("Review commit: ")[1].strip()


with tempfile.TemporaryDirectory() as tmp:
    git("init", "-q", tmp + "/repo")
    os.chdir(tmp + "/repo")
    Path("release").write_text("original")
    Path("runtime").write_text("original")
    first = commit("original")
    Path("release").unlink()
    Path("runtime").write_text("generated")
    Path("api").write_text("first")
    generated = commit("downloaded build")
    archive = Path("../baseline.zip")
    with zipfile.ZipFile(archive, "w") as z:
        z.write("runtime")
        z.write("api")
    Path("api").write_text("second")
    next_build = commit("new operation")
    Path("runtime").write_text("incompatible")
    conflict = commit("overlapping update")

    git("checkout", "-qb", "integration", first)
    Path("generation-provenance.json").write_text(json.dumps({
        "custom_code_ref": first, "download_sha256": hashlib.sha256(archive.read_bytes()).hexdigest(),
    }))
    Path("runtime").write_text("customized")
    Path("release").write_text("maintained")
    Path("api").write_text("first")
    head = commit("integrate the download with customizations")
    reviewed = merge(generated)
    assert git("rev-parse", reviewed + "^{tree}") == git("rev-parse", "HEAD^{tree}")
    assert git("merge-base", reviewed, next_build) == generated
    # The following regeneration works with Git's default merge base.
    tree = git("merge-tree", "--write-tree", reviewed, next_build)
    assert git("diff", "--name-only", head, tree) == "api"
    assert git("show", tree + ":api") == "second"
    assert git("rev-parse", merge(next_build) + "^{tree}") == tree
    merge(conflict, "CONFLICT")
    merge(first, "Unexpected merge base")
    archive.write_bytes(b"wrong download")
    merge(generated, "checksum")
    assert git("rev-parse", "HEAD") == head and not git("status", "--porcelain")
    os.chdir(helper.parent)
