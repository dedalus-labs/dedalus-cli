"""Preview a generated commit using the verified, previously integrated ZIP as the base."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile
import zipfile


def git(*args, env=None):
    return subprocess.check_output(["git", *args], env=env, text=True).strip()


def archive_tree(archive, digest):
    if hashlib.sha256(archive.read_bytes()).hexdigest() != digest:
        raise SystemExit("Archive checksum differs from generation-provenance.json")
    # Build a tree without checking out generator files or changing the real index.
    with tempfile.TemporaryDirectory() as tmp, zipfile.ZipFile(archive) as files:
        env = dict(os.environ, GIT_INDEX_FILE=str(Path(tmp) / "index"))
        entries = bytearray()
        for item in files.infolist():
            if item.is_dir():
                continue
            oid = subprocess.check_output(["git", "hash-object", "-w", "--stdin"],
                                          input=files.read(item)).strip()
            mode = b"100755" if (item.external_attr >> 16) & 0o111 else b"100644"
            entries.extend(mode + b" " + oid + b"\t" + item.filename.encode() + b"\0")
        subprocess.run(["git", "update-index", "-z", "--index-info"],
                       input=entries, env=env, check=True)
        return git("write-tree", env=env)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path, help="Previously integrated download")
    parser.add_argument("incoming", help="New pristine generated commit")
    parser.add_argument("--commit", action="store_true", help="Print an unreferenced merge commit")
    args = parser.parse_args()
    head = git("rev-parse", "HEAD")
    incoming = git("rev-parse", "--verify", "--end-of-options", args.incoming + "^{commit}")
    provenance = json.loads(git("show", head + ":generation-provenance.json"))
    previous = provenance["custom_code_ref"]
    if git("merge-base", "--all", head, incoming) != previous or incoming == previous:
        raise SystemExit("Unexpected merge base. Check the generated history before proceeding.")
    if git("rev-list", "--merges", previous + ".." + incoming):
        raise SystemExit("Expected a linear generated branch")
    base = archive_tree(args.archive, provenance["download_sha256"])
    result = subprocess.run(["git", "merge-tree", "--write-tree", "--merge-base=" + base,
                             head, incoming], capture_output=True, text=True)
    if result.returncode:
        raise SystemExit(result.stdout + result.stderr)
    tree = result.stdout.strip()
    subprocess.run(["git", "diff", "--stat", head, tree], check=True)
    print("Merged tree:", tree)
    if args.commit:
        print("Review commit:", git("commit-tree", tree, "-p", head, "-p", incoming,
                                    "-m", "chore(api): integrate generated CLI updates"))


if __name__ == "__main__":
    main()
