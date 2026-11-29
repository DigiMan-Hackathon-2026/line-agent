// Prints the URL to use in a clinic's LINE link or QR code.
const [id, slug] = process.argv.slice(2);
if (!/^@[a-z0-9._-]+$/iu.test(id ?? "") || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(slug ?? "") || slug.length > 40) {
  console.error("Usage: node scripts/line/clinic-pilot-link.mjs @LINE_ID clinic-slug");
  process.exitCode = 1;
} else {
  const account = encodeURIComponent(id);
  const message = encodeURIComponent(`!来院案内 ${slug}`).replace("!", "%21");
  console.log(`https://line.me/R/oaMessage/${account}/?${message}`);
}
