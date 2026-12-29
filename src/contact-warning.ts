// Shared by the local preview and Worker. This is only a review hint.
// Require a domestic trunk prefix or country code so that a date such
// as 20241229 isn't parsed as a Seoul telephone number.
const phone =
  /(?:^|\D)(?:0|\+?82(?:[\s().-]*0)?[\s().-]*)(?:1[016789]|2|3[1-3]|4[1-4]|5[1-5]|6[1-4]|50\d?|[78]0)[\s().-]*\d{3,4}[\s.-]*\d{4}(?!\d)/u;
const identity = /(?:^|\D)\d{6}[- ]?[1-8]\d{6}(?!\d)/u;
const email =
  /[\p{L}\d._%+-]+\s*@\s*[\p{L}\d.-]+\.[\p{L}]{2,}|[\w.+-]+@[\w.-]+/u;

export function contactWarning(text: string) {
  const plain = text
    .normalize("NFKC")
    .replace(/[\u200b-\u200f\ufeff]/g, "")
    .replace(/[\p{Pd}\u2212]/gu, "-");
  return phone.test(plain) || identity.test(plain) || email.test(plain);
}
