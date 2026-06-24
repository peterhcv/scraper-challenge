import axios from "axios";
import { createWriteStream, existsSync, statSync } from "node:fs";
import { rm } from "node:fs/promises";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { URL_DESCARGA_PDF, USER_AGENT } from "../client/constants.js";
import {
  type BackoffOptions,
  withExponentialBackoff,
} from "../utils/backoff.js";

function sanitizeFileName(name: string, fallback: string): string {
  const sanitized = name.replace(/[^A-Za-z0-9._-]/g, "_").replace(/^_+|_+$/g, "");
  return sanitized || fallback;
}

export async function downloadPdf(
  uuid: string,
  fileBaseName: string,
  sessionCookie: string,
  destDir: string,
  backoffOptions: BackoffOptions = {},
): Promise<string> {
  await mkdir(destDir, { recursive: true });

  const fileName = `${sanitizeFileName(fileBaseName, uuid)}.pdf`;
  const filePath = path.join(destDir, fileName);
  const url = `${URL_DESCARGA_PDF}?uuid=${uuid}`;

  if (existsSync(filePath) && statSync(filePath).size > 0) {
    return filePath;
  }

  try {
    await withExponentialBackoff(async () => {
      const response = await axios.get(url, {
        responseType: "stream",
        headers: {
          Cookie: sessionCookie,
          "User-Agent": USER_AGENT,
        },
      });

      const writer = createWriteStream(filePath);
      try {
        await pipeline(response.data, writer);
      } catch (error) {
        response.data.destroy();
        throw error;
      }
    }, backoffOptions);
  } catch (error) {
    await rm(filePath, { force: true });
    throw error;
  }

  return filePath;
}
