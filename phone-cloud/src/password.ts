import { scrypt } from "node:crypto";

/** Same scrypt$salt$hash string the desktop Flow sign-in stores. */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  try {
    const [algo, salt, digest] = stored.split("$");
    if (algo !== "scrypt" || !salt || !digest) return false;
    const key = await new Promise<Buffer>((resolve, reject) => {
      scrypt(password, Buffer.from(salt, "hex"), 32, { N: 16384, r: 8, p: 1 }, (error, derived) => {
        if (error) reject(error);
        else resolve(derived);
      });
    });
    const got = key.toString("hex");
    if (got.length !== digest.length) return false;
    let diff = 0;
    for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ digest.charCodeAt(i);
    return diff === 0;
  } catch {
    return false;
  }
}
