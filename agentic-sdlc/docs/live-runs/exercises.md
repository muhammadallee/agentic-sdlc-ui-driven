# The two live exercises

> **Agreed by the owner on 28 December 2026**, both requests and both lists of checks. Each paid run still needs its own permission and a spending limit.

Two small pieces of work show whether the product does what it promises: a new product from an empty repository, and a change to what came out of it. The same engine commit has to do both.

The agents never see the checks. The requests therefore name every label that the checks look for.

## Exercise 1: bookmarks

> A page for my bookmarks. A form has the fields "Title" and "Address" and the button "Save bookmark". Saved bookmarks are in a list, newest first, and each title links to its address. Each bookmark has a button "Delete" followed by its title, for example "Delete Weather". An address that does not start with http:// or https:// is refused with the message "Enter an address that starts with http:// or https://", and nothing is saved. Without bookmarks the page says "No bookmarks yet". Bookmarks are kept in this browser and are still there after a reload. There is no server and no sign-in.

It passes when:

- the page says "No bookmarks yet", and stops saying it after the first bookmark
- the newest is on top, and each title links to its address
- they are still there after a reload
- **Delete** removes that bookmark and no other, also after a reload
- `javascript:alert(1)`, `ftp://files.example/` and `weather.example` are refused with the message, and the list stays as it was

## Exercise 2: tags

On the merged result of exercise 1:

> Add tags to the bookmarks. The form gets the optional field "Tags", separated by commas. Each bookmark shows its tags. A field labelled "Filter by tag" has "All" and every tag in use, and shows only the bookmarks with the chosen tag. Bookmarks saved before this change stay and have no tags. The filter does not have to survive a reload.

It passes when:

- everything from exercise 1 is still true
- tags with spaces around them are accepted, shown, and listed once in the filter
- the filter shows the bookmarks with that tag, and "All" shows every one again
- tags are still there after a reload
- a bookmark that was saved with the version of exercise 1 is still there after the update, without tags

## Running the checks

Build the merged version, then from `ui/`:

```sh
EXERCISE_1=<folder with index.html> npx playwright test -c live-checks bookmarks
EXERCISE_1=<folder> EXERCISE_2=<folder> npx playwright test -c live-checks
```

They cost nothing and need no network. The checks were tried on a page written by hand: it passes, and for each of nine broken promises the check that belongs to it fails.

## After each run

Save the record in `records/`, also of a run that was given up, and fill in the four lines at its end:

```sh
dc record <iteration> > docs/live-runs/records/<date>-<iteration>.md
```
