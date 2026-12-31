-- his_is_clean_text also refuses Unicode format characters (category Cf):
-- the zero-width space U+200B, the soft hyphen U+00AD, the byte-order mark
-- U+FEFF, word joiners and invisible operators, Arabic and Syriac number
-- signs, the Mongolian vowel separator, interlinear annotation marks, and the
-- tag characters, as well as the text-direction marks it refused before.
-- They are invisible, so a name or note holding one looks like another that
-- does not. The zero-width non-joiner and joiner (U+200C, U+200D) stay
-- allowed: Indian scripts use them inside words.
--
-- PostgreSQL's regular expressions have no Unicode categories, so the class
-- lists the Cf code points of Unicode 17 explicitly. The shared JS rule
-- (HIDDEN in shared/src/contracts/common.js) uses \p{Cf}; a test compares the
-- two over every code point, so a newer Unicode in Node fails it until this
-- list is extended.
--
-- Same signature, volatility, strictness, parallel safety and search_path as
-- the function in 20261213045827_patients; CREATE OR REPLACE keeps its owner
-- and grants. Existing rows are not checked again: a CHECK is checked on
-- insert and update.
-- Written with \u and \U escapes so this file shows what it matches.
CREATE OR REPLACE FUNCTION his_is_clean_text(t text) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SET search_path = pg_catalog AS $$
  SELECT t <> '' AND t = btrim(t, ' ')
     AND t !~ '[\u0001-\u001f\u007f-\u009f\u00ad\u0600-\u0605\u061c\u06dd\u070f\u0890\u0891\u08e2\u180e\u200b\u200e\u200f\u2028\u2029\u202a-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]'
$$;
