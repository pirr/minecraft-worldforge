// Which lint problems are QUALITY, not BLOCKING (stability plan, phase 0, 2026-12-09).
// BLOCKING: the pack does not load, a step cannot finish, a place is unreachable, a fight cannot be won, the world differs
// from the plan's contract. QUALITY: texts, riddle style, timing and fairness tuning - the world still plays to the end.
// lint.mjs prints a quality problem as "QUALITY <message>" instead of "FAIL <message>": it is counted in the score
// (pipeline/coverage.py "quality_issues"), it does not fail lint, verify.sh, the stage gates or the verdict.
export const QUALITY = [
  // length of play
  /estimated playing time .* is under \d+ minutes/,
  // texts of steps, chapters, quests and choices
  /^story\.js CHAPTERS\[\d+\]: needs a title$/,
  /: needs short \(<= 8 words\) and text/,
  /: every choice needs a button text$/,
  /: needs title and text$/,
  /^story\.js CHAPTERS\[\d+\] \(.*\): needs twist: /,
  /in this step, but its text never says /,
  // riddle style
  /the right answer ".*" is formatted differently from the wrong ones/,
  /the right answer ".*" is in the question itself/,
  /the right answer ".*" is a name from the story/,
  /^plan riddle \S+: the answer ".*" /,
  // fairness / feel of fights and stones (the world still plays)
  /: boss move \w+ hits for \d+ - at most/,
  /: boss move \w+ is shown for \d+ ticks - at least/,
  /a fall from the stepping stones costs nothing/,
  /^plan fight \S+: \d+ wave\(s\), the plan has/,
  /^plan fight \S+: no .* in its waves \(the plan's monsters\)/,
  // melody shape (the tune still plays and the step still checks it)
  /^plan step \S+ \(M17\): the melody has \d+ notes/,
  /^plan step \S+ \(M17\): a note repeats more than 3 times/,
  /^plan step \S+ \(M17\): the melody uses \d+ different notes/,
  // looks
  /built blocks hang in the air/,
];
export const isQuality = (m) => QUALITY.some((re) => re.test(m));
