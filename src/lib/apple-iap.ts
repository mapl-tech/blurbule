import "server-only";
import { readFileSync } from "node:fs";
import {
  Environment,
  SignedDataVerifier,
  type JWSRenewalInfoDecodedPayload,
  type JWSTransactionDecodedPayload,
  type ResponseBodyV2DecodedPayload,
} from "@apple/app-store-server-library";
import { appleClientId } from "./apple";
import { ON_PUBLIC_ADDRESS } from "./site-url";

// Checking what Apple signs about in-app purchases (the user, 2026-12-24: "the mobile app should take payments on the app
// not link to the website"): the transactions and renewal information the app sends us, and Apple's server notifications.
// Apple signs each as a JWS whose certificate chain ends at Apple Root CA - G3; Apple's own library checks the chain, the
// signature, that it's for this app (its bundle ID) and for the environment asked (SignedDataVerifier).
//
// Environments, in APPLE_IAP_ENVIRONMENTS (comma-separated; Production,Sandbox when unset): Production is the App
// Store, and needs APPLE_APP_ID (the app's Apple ID, a number from App Store Connect); Sandbox is TestFlight and App
// Review, whose purchases cost nothing: Apple reviews the app against the live server, so it has to accept them, and only
// the testers we invite in TestFlight can make them. Xcode is Xcode's StoreKit testing, whose transactions Apple's library
// doesn't check at all (they're signed on the Mac), so it's refused on a public address: only a copy on this Mac (the
// test copy) may list it. APPLE_IAP_TEST_ROOTS (comma-separated certificate files) adds roots for the test copy's
// stand-in Apple, likewise never on a public address.

/**
 * Apple Root CA - G3 (https://www.apple.com/certificateauthority/AppleRootCA-G3.cer, DER), downloaded 2026-12-25 and
 * checked against Apple's SHA-256 fingerprint 63:34:3A:BF:B8:9A:6A:03:EB:B5:7E:9B:3F:5F:A7:BE:7C:4F:5C:75:6F:30:17:B3:A8:C4:88:C3:65:3E:91:79.
 * Valid until April 30, 2039.
 */
const APPLE_ROOT_CA_G3 = "MIICQzCCAcmgAwIBAgIILcX8iNLFS5UwCgYIKoZIzj0EAwMwZzEbMBkGA1UEAwwSQXBwbGUgUm9vdCBDQSAtIEczMSYwJAYDVQQLDB1BcHBsZSBDZXJ0aWZpY2F0aW9uIEF1dGhvcml0eTETMBEGA1UECgwKQXBwbGUgSW5jLjELMAkGA1UEBhMCVVMwHhcNMTQwNDMwMTgxOTA2WhcNMzkwNDMwMTgxOTA2WjBnMRswGQYDVQQDDBJBcHBsZSBSb290IENBIC0gRzMxJjAkBgNVBAsMHUFwcGxlIENlcnRpZmljYXRpb24gQXV0aG9yaXR5MRMwEQYDVQQKDApBcHBsZSBJbmMuMQswCQYDVQQGEwJVUzB2MBAGByqGSM49AgEGBSuBBAAiA2IABJjpLz1AcqTtkyJygRMc3RCV8cWjTnHcFBbZDuWmBSp3ZHtfTjjTuxxEtX/1H7YyYl3J6YRbTzBPEVoA/VhYDKX1DyxNB0cTddqXl5dvMVztK517IDvYuVTZXpmkOlEKMaNCMEAwHQYDVR0OBBYEFLuw3qFYM4iapIqZ3r6966/ayySrMA8GA1UdEwEB/wQFMAMBAf8wDgYDVR0PAQH/BAQDAgEGMAoGCCqGSM49BAMDA2gAMGUCMQCD6cHEFl4aXTQY2e3v9GwOAEZLuN+yRhHFD/3meoyhpmvOwgPUnPWTxnS4at+qIxUCMG1mihDK1A3UT82NQz60imOlM27jbdoXt2QfyFMm+YhidDkLF1vLUagM6BgD56KyKA==";

export type AppleEnvironment = "Production" | "Sandbox" | "Xcode";

const KNOWN: Record<AppleEnvironment, Environment> = { Production: Environment.PRODUCTION, Sandbox: Environment.SANDBOX, Xcode: Environment.XCODE };

/** The environments accepted here, in the order tried. */
export function appleEnvironments(): AppleEnvironment[] {
  const listed = (process.env.APPLE_IAP_ENVIRONMENTS || "Production,Sandbox")
    .split(",")
    .map((s) => s.trim())
    .filter((s): s is AppleEnvironment => s in KNOWN);
  // StoreKit testing's transactions aren't signed by Apple: never on a public address.
  return [...new Set(listed)].filter((e) => e !== "Xcode" || !ON_PUBLIC_ADDRESS);
}

/** The app's Apple ID (App Store Connect), which Apple's library needs for Production; null until the app is set up there. */
const appAppleId = () => {
  const n = Number(process.env.APPLE_APP_ID?.trim());
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};

/** Apple's root, and on this Mac's test copy only, the stand-in Apple's. */
function roots(): Buffer[] {
  const list = [Buffer.from(APPLE_ROOT_CA_G3, "base64")];
  if (!ON_PUBLIC_ADDRESS) {
    for (const f of (process.env.APPLE_IAP_TEST_ROOTS || "").split(",").map((s) => s.trim()).filter(Boolean)) {
      const raw = readFileSync(f);
      const pem = raw.toString("utf8").match(/-----BEGIN CERTIFICATE-----([\s\S]+?)-----END CERTIFICATE-----/);
      list.push(pem ? Buffer.from(pem[1].replace(/\s+/g, ""), "base64") : raw);
    }
  }
  return list;
}

/** The test copy's stand-in Apple, which can't answer revocation checks: never on a public address. */
const offline = () => process.env.APPLE_IAP_ONLINE_CHECKS === "off" && !ON_PUBLIC_ADDRESS;

let cache: { key: string; verifiers: { env: AppleEnvironment; v: SignedDataVerifier }[] } | null = null;

/** One verifier per environment accepted (Production only once APPLE_APP_ID is set). */
function verifiers() {
  const envs = appleEnvironments();
  const id = appAppleId();
  const key = JSON.stringify([envs, id, appleClientId(), process.env.APPLE_IAP_TEST_ROOTS || "", offline()]);
  if (cache?.key === key) return cache.verifiers;
  const r = roots();
  const list = envs
    .filter((env) => env !== "Production" || id !== null)
    // Online checks: certificate revocation (OCSP, asked of Apple) and today's date against the certificates'. The test
    // copy's stand-in Apple has no revocation service, so APPLE_IAP_ONLINE_CHECKS=off turns them off, on this Mac only.
    .map((env) => ({ env, v: new SignedDataVerifier(r, env !== "Xcode" && !offline(), KNOWN[env], appleClientId(), env === "Production" ? id! : undefined) }));
  cache = { key, verifiers: list };
  return list;
}

/** Tries each environment accepted, in order; the first that checks out, or null when none does. */
async function first<T>(check: (v: SignedDataVerifier) => Promise<T>): Promise<{ env: AppleEnvironment; value: T } | null> {
  for (const { env, v } of verifiers()) {
    try {
      return { env, value: await check(v) };
    } catch {
      // Not for this environment, or not Apple's: the next one is tried.
    }
  }
  return null;
}

/** A transaction Apple signed (the app's Transaction.jwsRepresentation, or a notification's signedTransactionInfo), checked. */
export const appleTransaction = (jws: string) => first<JWSTransactionDecodedPayload>((v) => v.verifyAndDecodeTransaction(jws));

/** Renewal information Apple signed (the app's RenewalInfo jwsRepresentation, or a notification's signedRenewalInfo), checked. */
export const appleRenewalInfo = (jws: string) => first<JWSRenewalInfoDecodedPayload>((v) => v.verifyAndDecodeRenewalInfo(jws));

/** One of Apple's server notifications (its signedPayload), checked. */
export const appleNotification = (signedPayload: string) => first<ResponseBodyV2DecodedPayload>((v) => v.verifyAndDecodeNotification(signedPayload));

/** Whether any environment can be checked here (none when APPLE_IAP_ENVIRONMENTS lists only Production and APPLE_APP_ID isn't set). */
export const appleIapConfigured = () => verifiers().length > 0;
