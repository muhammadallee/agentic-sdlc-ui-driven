# What GitLab 16.8 and Oracle 19c have to do

The intended targets have never been used. Everything below was tested with stand-ins only. The owner arranges the two systems (D4).

## What is needed

| System | Needed |
|---|---|
| GitLab | Version 16.8, a runner that can run Docker images, and an **empty group** with `sandbox` in its name. A new token for everyday work and one for releases, both of a Maintainer. Not the old group `GLwebgoat`, and not the token stored now |
| Oracle | Version 19c, an **empty schema** with `sandbox` in its name that may create tables, and a second user that may only read it |

Tokens and passwords go into the credential store of the computer. They are never sent in a chat, a file or an environment variable.

## What has to be shown

| System | It has to | Tested with a stand-in in |
|---|---|---|
| GitLab | Report version 16.8 | not yet |
| GitLab | Refuse to merge another commit than the reviewed one | `merge.test.ts`, `reviewed-heads.test.ts` |
| GitLab | Hold back publishing when a pipeline fails | `release-service.test.ts` |
| GitLab | Go on with an interrupted release without making anything twice | `release-execute.test.ts` |
| GitLab | Leave the first tag alone at a second release | `release-execute.test.ts` |
| Oracle | Report version 19 | not yet |
| Oracle | Run the migrations on an empty schema | not yet. The generated project does this in its own tests |
| Oracle | Give the expected rows for a query | not yet |
| Oracle | Give the structure of a schema to a user that may only read | `api/test/oracle.test.ts` |

The tests against the real systems are written when the systems are there. Before that they could not be tried, and a test that never ran proves nothing.
