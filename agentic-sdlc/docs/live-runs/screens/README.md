# Pictures of real runs

These runs called real Claude and a real test group on gitlab.com between 18 and 22 December 2026. The pictures were taken on 28 December from a copy of the recorded data, shown in the page as it looks now.

**Good to know when you look at them:**

- A script played the person and approved each review. No one read and judged the artifacts at the time.
- The name of the person and of the GitLab group are replaced. Nothing else is changed.
- "Which file versions this covered was not kept at the time" is correct. The tool began to keep that later.

## The software that was built

Agents wrote these two pages. For the pictures they were started on this computer and filled with example links.

### Link list, iteration I-0013

A new page from an empty repository. It keeps its links in the browser.

**This iteration did not finish.** The last check failed because an agent added more browsers to the tests, and the check had installed only one of them. The page itself starts and works as pictured, but it was never approved or merged.

| Filled in | Refuses an unsafe address | On a phone |
|---|---|---|
| ![Link list with three links](built-link-list-desktop.png) | ![An error under the address field](built-link-list-refuses-unsafe-address.png) | ![Link list at phone width](built-link-list-phone.png) |

### Bookmarks, iteration I-0011

A page added to an existing project. It was finished and merged. Its tests passed against the real backend and a real Oracle database at the time ([results](../../m6/evidence/real-gitlab.md)).

**For these pictures a small stand-in answered instead of the backend.**

| Filled in | Asks for the address | On a phone |
|---|---|---|
| ![Bookmarks with four entries](built-bookmarks-desktop.png) | ![A message under the URL field](built-bookmarks-empty-address.png) | ![Bookmarks at phone width](built-bookmarks-phone.png) |

The backend of iteration I-0009 has no page of its own. Its code is in the pictures below.

## The tool while it built them

### A finished backend

Iteration I-0009, all stages done and merged.

![Visual Flow with every stage done](01-backend-finished.png)

### Every agent run, with its time and cost

33 runs, 6.53 dollars. Most of the time went into the checks, not the agents.

![Agent runs, decisions, attempts, time and cost](02-agents-time-and-cost.png)

### What was approved, and at which review

![List of artifacts with approval marks](03-approved-artifacts.png)

### The code

![Changed files of the backend](04-backend-code.png)

![Changed files of the frontend](05-frontend-code.png)

### Stopped, because a person is needed

The unfinished link list. Extra passes were allowed by hand, which is why it says 11 and not 3.

![A stopped iteration with the reason](06-stopped-for-a-person.png)

### The files of Spec Kit

![The list of Spec Kit files](07-spec-kit-files.png)

![One of them opened](08-spec-kit-file-open.png)

### Releases

![Published and canceled releases](09-releases.png)
