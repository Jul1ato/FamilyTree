// The LAM splat SDK ships no type declarations (build/*.module.js only).
// ModelStage narrows what it uses at the call site; everything else stays
// out of our type surface on purpose.
declare module "gaussian-splat-renderer-for-lam";
