/**
 * Single home for version identity.
 *
 * VALIDATOR_VERSION must equal package.json's version at all times; a drift
 * test enforces it. The determinism contract is (manifest, validator version)
 * = verdict, so the version string is part of the hashed report.
 *
 * MANIFEST_SCHEMA_VERSION is the CONTRACT version manifests declare.
 */

export const VALIDATOR_VERSION = "0.2.0";
export const MANIFEST_SCHEMA_VERSION = "0.2.0";
