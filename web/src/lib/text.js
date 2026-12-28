/* Text helpers with no DOM. */

/** The user-perceived characters of a string (emoji with joiners, accents) so a cut never lands inside one. */
export function graphemes(s) {
  if (typeof Intl !== 'undefined' && Intl.Segmenter) return Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(s), (x) => x.segment);
  return Array.from(s); // code points: still never half of a surrogate pair
}

/** A name as part of a file name: letters of any alphabet and digits, Latin ones without their accents ("Nguyễn Văn Đức" -> "nguyen-van-duc"). */
export function fileSlug(s, other) {
  const plain = s.normalize('NFKD').replace(/(\p{Script=Latin})[\u0300-\u036f]+/gu, '$1').replace(/đ/g, 'd').replace(/Đ/g, 'D').normalize('NFC');
  return Array.from(plain.replace(/[^\p{L}\p{M}\p{N}_-]+/gu, '-').toLowerCase()).slice(0, 32).join('').replace(/^-+|-+$/g, '') || other;
}
