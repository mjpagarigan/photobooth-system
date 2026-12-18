ALTER TABLE frame_slots ADD COLUMN rotation REAL NOT NULL DEFAULT 0 CHECK (rotation >= -180 AND rotation <= 180);
ALTER TABLE frame_slots ADD COLUMN layer_placement TEXT NOT NULL DEFAULT 'behind-frame' CHECK (layer_placement IN ('behind-frame', 'above-frame'));
