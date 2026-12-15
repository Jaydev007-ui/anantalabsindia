export async function GET() {
  return new Response("google-site-verification: google5b1e7843f162666e.html", {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    },
  });
}
