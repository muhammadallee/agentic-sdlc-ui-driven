# Proposed setup flow

Double-click index.html in Chrome. Pick a case in the guide. Use the product buttons to make decisions. Guide jumps assume earlier answers and stop before spending. On phones, open Guide to see the map. Copy notes before refreshing. Changing cases resets the example and keeps notes in memory.

Everything is simulated, including file names, terminal instructions, money, closing and reopening, and changes requested at review. Do not run the example commands. There is no persistent storage. The examples use scripted review text and one active workspace at a time.

From this directory use node build.mjs to bundle the existing UI dependencies, python src/shrink-icons.py to keep only the icons that are used (about 1 MB instead of 6), and node src/check.mjs to check the local file in headless Chrome. No server is needed.
