<?php

// Loads the shared API catalog (copied from shared/i18n/api by scripts/sync-i18n.mjs).
return json_decode(file_get_contents(__DIR__.'/api.json'), true, 512, JSON_THROW_ON_ERROR);
