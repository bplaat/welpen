/*
 * Copyright (c) 2026 Bastiaan van der Plaat
 *
 * SPDX-License-Identifier: MIT
 */

import './style.css';
import { Game } from './game';

(window as unknown as { game: Game }).game = new Game();
