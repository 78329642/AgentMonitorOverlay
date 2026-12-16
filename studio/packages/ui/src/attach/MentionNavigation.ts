import { createContext } from "react";
import type { Topic } from "@amo-studio/protocol";

export const MentionTopics = createContext<readonly Topic[]>([]);
export const MentionNavigation = createContext<((kind: string, id: string) => void) | null>(null);
