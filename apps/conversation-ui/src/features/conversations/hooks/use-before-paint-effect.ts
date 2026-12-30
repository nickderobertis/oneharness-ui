import { useEffect, useLayoutEffect } from "react";

// React warns of a layout effect while rendering on a server, where there is nothing to measure.
export const useBeforePaintEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;
