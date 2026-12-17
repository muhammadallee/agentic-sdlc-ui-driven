# Guidelines

Every generation stage loads `global/` first and then its own folder, each in file-name order.
Only `.md` files are loaded; `README.md` is skipped; sub-folders are an error.

A gate records the hash of every guideline it was approved under. Editing one of those files
sends affected iterations back for re-approval. These files cannot override immutable controls
(plan section 1.4, level 1).
