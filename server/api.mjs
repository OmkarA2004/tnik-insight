import {ResearchApiError, externalCompound} from "../public/api.js";
import {externalEvidence} from "./evidence.mjs";

export async function handleApi(request, _env, fetcher = fetch) {
  const {pathname, searchParams} = new URL(request.url);

  if (pathname === "/api/docking") {
    return Response.json(
      {message: "Live docking requires the TNIK compute server."},
      {status: 503}
    );
  }

  if (!["/api/compound", "/api/depiction", "/api/evidence"].includes(pathname)) {
    return null;
  }

  const headers = {
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  };

  if (request.method !== "GET") {
    return Response.json(
      {message: "Use GET for this lookup."},
      {status: 405, headers: {...headers, Allow: "GET"}}
    );
  }

  try {
    if (pathname === "/api/evidence") {
      const name = (searchParams.get("name") || "").trim();
      const inchiKey = (searchParams.get("inchikey") || "").trim();

      if (!name || name.length > 100) {
        throw new ResearchApiError("A valid compound name is required.", 400);
      }

      if (!/^[A-Z]{14}-[A-Z]{10}-[A-Z]$/i.test(inchiKey)) {
        throw new ResearchApiError("A valid standard InChIKey is required.", 400);
      }

      const result = await externalEvidence({name, inchiKey}, fetcher);
      return Response.json(result, {headers});
    }

    if (pathname === "/api/depiction") {
      const cid = searchParams.get("cid") || "";
      if (!/^\d{1,12}$/.test(cid)) {
        throw new ResearchApiError("Enter a valid PubChem CID.", 400);
      }

      const image = await fetcher(
        "https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/" +
          cid + "/PNG?image_size=large",
        {
          headers: {Accept: "image/png"},
          signal: AbortSignal.timeout(8000)
        }
      );

      if (!image.ok || !/^image\/png(?:;|$)/i.test(image.headers.get("content-type") || "")) {
        throw new ResearchApiError(
          "The PubChem structure image could not be loaded.",
          image.status === 404 ? 404 : 502
        );
      }

      return new Response(image.body, {
        headers: {
          ...headers,
          "Content-Type": "image/png",
          "Cache-Control": "public, max-age=604800"
        }
      });
    }

    const result = await externalCompound(
      searchParams.get("q"),
      searchParams.get("type") ?? "auto",
      fetcher
    );

    return Response.json(result, {headers});
  } catch (error) {
    const status = error instanceof ResearchApiError ? error.status : 502;
    const message = error instanceof ResearchApiError
      ? error.message
      : "The external research source could not be reached. Try again when online.";

    return Response.json({message}, {status, headers});
  }
}
