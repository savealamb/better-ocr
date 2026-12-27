# better-ocr
![The word puzzle, read as n w z z l e before and as puzzle after a small bend](docs/cover.png)

Scanners capture the ink, but optical character recognition (OCR) can still mistake a handwritten p for an n. better-ocr shows which strokes change the reading and searches for the smallest smooth bend that works on your own ink.

It reads lowercase letters drawn one at a time, cannot scan pages or photos, and has no demonstrated advantage over other OCR products.

Write a word. A small neural network reads each letter. Drag the slider and the misread letters bend, in place, until they read correctly. The ink stays yours.

**Try it:** https://savealamb.github.io/better-ocr/ or open `app/index.html` in a browser. There is nothing to install and nothing is sent anywhere.

## How it works
1. **Read.** Strokes are resampled to 64 points, drawn on a 24 x 24 grid and read by a convolutional network (about 118,000 weights) trained from scratch.
2. **Bend.** The renderer has a gradient, so the error flows from the answer back through the network to the pen points. Each stroke may only move along six slow cosine curves. Movement and wiggle both cost, and a straight stroke may only shift, tilt or change length.
3. **Check.** The bent strokes are rendered again from scratch and read again. If the right letter is not on top with enough confidence, a point had to move too far, or a stroke became wavy, better-ocr says no small change fixes it.

## Does it only fool its own network?
The risk with any smallest-change method is that it finds a trick, not an improvement. So two models of other kinds, which took no part in the bending, read the same letters. All letters come from 20 writers that no model trained on.

| 50 letters better-ocr fixed | As written | Random bend, same size | better-ocr's bend |
|---|---|---|---|
| Judge 1 (support vector machine) reads right | 15 | 16 | **25** |
| Judge 2 (decision trees) reads right | 15 | 15 | **31** |

![Letters read correctly by each judge model](docs/results.png)

The reader gets 93.2% of 1,040 test letters right. It misreads 71. better-ocr fixes 50 of those, with a typical largest move of 8% of the letter's size, and says it cannot fix the other 21. After the bend the judges still misread 25 and 19 of the 50 fixed letters, so the help is real but partial.

Settings were chosen on 8 of the training writers, not on the test writers. The test writers have been scored five times: once for each version of the reader, once for an idea we dropped, and once for the no-wobble rule below. Version 2 misread 90 and fixed 63; the judges read 26 and 24 of those as written and 47 and 46 after. All of them point the same way.

A bend may not teach a wobble. Straight strokes stay straight, and a bend that adds more than 25 degrees of turning to any stroke is refused. We added this late, after a tall-stemmed a drawn by an AI reviewer came back with a wavy stem. Both limits were set on the training writers. On the test writers the rule changed 11 of the 56 letters fixed before: six are now refused and five get a different bend. Without it the judges read 16 and 16 of the 56 as written, and 25 and 35 after the bend.

The page adds one check that is not in these numbers, because the test letters come without ruled lines. If a small letter such as a reads as a tall one such as d, and still stands well above the dashed line after the bend, the page says "Too tall" and shows a clear letter on the lines instead of a bend.

The dropped idea, tried before that rule: make each bend convince a second network too. On the test writers it fixed 51 letters instead of 56, and the judges read 25 and 39 of those after the bend. We left it out because it refused more letters and doubled both the download and the wait. Its numbers, and those of the earlier versions, are in `ml/history.json`.

## Does it read plain printed letters?
Version 2 did not always. A textbook round a came out as o, because the real writers rarely print one, and some printed e's were refused, because the "not a letter" examples included a circle with a bar through it. Version 3 also trains on computer-drawn printed letters (`ml/printed.py`) and no longer counts that circle as a mark.

A second set of printed letters, drawn separately and never used for training (`test/printed-shapes.mjs`), checks it: 614 of 624 letters read correctly (98.4%, up from 83.8% for version 2), none refused, and better-ocr can bend all 10 misreads into place. One shape, a two-storey a that had been drawn like an 8, was corrected after the first run; with the faulty shape the score was 96.8%.

Run it yourself: `ml/judge-test.json` holds the counts, `docs/repairs.png` shows every misread test letter, failures included.

## Limits
- Most letters already read right (93 in 100 on the test writers), so in your own word a bend is occasional.
- A bend that satisfies the network can still look like the old letter to a person, for example an a whose stem is only slightly shorter.
- The four examples on the page, including the two in the video, are picked, not typical: every misread letter in them can be fixed, and both judges read every bent letter right. The table above and `docs/repairs.png` show the typical result.
- Tested with computer models, not with people. Better software reading is not proof of better human reading.
- One lowercase letter per box, a to z. No joined-up writing, capitals or digits.
- Trained on 40 writers using a stylus. Other scripts, letter styles and children's writing may be misread more often.
- It recognises only about half of marks that are not letters. Many boxes and scribbles are still read as letters. That is a choice: refusing a letter someone wrote clearly is worse.
- It cannot add a missing stroke or dot; it only bends what is there.

## Files
| Path | What it is |
|---|---|
| `app/` | the page; `engine.js` holds the renderer, network and bend |
| `ml/` | training and the two judge models, in Python with NumPy and scikit-learn |
| `test/` | engine tests, browser test, bend evaluation, judge test |
| `study/` | a two-minute blind reading test for people, ready to run, no results yet |
| `video/` | the script that renders the cover and the captioned video from the real page |
| `CONTRACT.md` | the exact maths that the Python and JavaScript versions share |

## Rebuild
Download [UJI Pen Characters (Version 2)](https://archive.ics.uci.edu/dataset/177) and put `ujipenchars2.txt` in `data/raw/`. Python 3.11 with NumPy, SciPy and scikit-learn, and Node 24.

```
python3 ml/train_v3.py holdout --extra 16 --epochs 100 && python3 ml/reject.py tune   # settings, on 8 held-out training writers
python3 ml/train_v3.py final --extra 16 --epochs 100 && python3 ml/reject.py final      # the reader in app/weights.js
python3 ml/judges.py train                                                                                 # the two judge models
node test/repair-eval.mjs && python3 test/judge-test.py && node test/chart.mjs                             # the results above
```

Tests: `node --test test/engine.test.mjs`, then `node test/printed.test.mjs --set final --engine --per-form 12`

## Credits
Handwriting: F. Prat, M. Castro, D. Llorens, A. Marzal, J. Vilar, *UJI Pen Characters (Version 2)*, UCI Machine Learning Repository, 2008, https://doi.org/10.24432/C5FG8S, CC BY 4.0; letters were resized, resampled and bent. Related work: C. L. Zitnick, "Handwriting Beautification Using Token Means", SIGGRAPH 2013.

Typeface: Cantarell, SIL Open Font License 1.1 (`app/fonts/OFL.txt`).

AI tools (Claude and DeepSeek V4.1 Flash) wrote most of the code and text. Codex fixed the rewrite caption, checked the claims, updated the branding and made the screen recording. The project was built during ForgeHacks December 2026.

## Recreate the recording

With Node, Playwright Core and Chromium available, run the following from the repository root. Set `PW` and `CHROME` to the module and executable paths if needed. Use a new, empty frames folder for each take.

```
node video/make-video.cjs --frames frames
node video/encode.cjs frames better-ocr-video.webm
```

The capture replays selected public UJI strokes and scripts the rewrite over the guide. The live reader supplies every score. The browser clock advances one frame at a time and WebCodecs encodes VP9 at 30 fps.
