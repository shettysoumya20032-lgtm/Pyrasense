// The context object lives in its own module so a hot reload of the provider
// or the engine does not create a new context and orphan mounted components.
import { createContext } from 'react';

export const SimContext = createContext<unknown>(null);
