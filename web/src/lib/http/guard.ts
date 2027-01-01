import "server-only";

type GuardOptions = {
  json?: boolean;
};

function crossSiteResponse(): Response {
  return Response.json({ error: "cross-site request rejected" }, { status: 403 });
}

export function guardApiRequest(
  request: Request,
  options: GuardOptions = {},
): Response | null {
  const url = new URL(request.url);
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") return crossSiteResponse();

  const origin = request.headers.get("origin");
  if (origin && origin !== url.origin) return crossSiteResponse();

  const referer = request.headers.get("referer");
  if (!origin && referer) {
    try {
      if (new URL(referer).origin !== url.origin) return crossSiteResponse();
    } catch {
      return crossSiteResponse();
    }
  }

  if (
    options.json &&
    request.method !== "GET" &&
    request.method !== "HEAD" &&
    request.method !== "OPTIONS"
  ) {
    const contentType = request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
    if (contentType !== "application/json") {
      return Response.json(
        { error: "Content-Type must be application/json" },
        { status: 415 },
      );
    }
  }
  return null;
}

