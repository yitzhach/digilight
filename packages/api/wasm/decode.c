/* decode.c: libjpeg-turbo's decoder for the DigiLight API Worker (docs/phase-8.md section 5).
 * A JPEG straight to RGBA at 1/1, 1/2, 1/4 or 1/8 size, so a large photo is never held whole.
 * An error calls the host's dl_fail, which throws: the instance is used for one photo only. */
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "jpeglib.h"

__attribute__((import_module("env"), import_name("dl_fail"))) void dl_fail(const char *msg);

static void fail(j_common_ptr cinfo) {
  char msg[JMSG_LENGTH_MAX];
  (*cinfo->err->format_message)(cinfo, msg);
  dl_fail(msg);
}
static int warnings;
static void quiet(j_common_ptr cinfo, int level) { if (level < 0) warnings++; (void)cinfo; }

/* out[0..6]: width, height, components, colour space (JCS_*), progressive, warnings, pixels. */
static uint32_t out[8];
uint32_t *dl_out(void) { return out; }
void *dl_alloc(size_t n) { return malloc(n); }
void dl_release(void *p) { free(p); }

/* One photo at a time: dl_begin reads the header and (denom 1 to 8) starts decoding at 1/denom,
 * as RGBA; dl_rows decodes up to n more rows into its buffer (out[6]) and says how many; dl_end
 * finishes. Header only: denom 0. out[0..1] is the output size once started. */
static struct jpeg_decompress_struct c;
static struct jpeg_error_mgr err;
static uint8_t *rows;
static size_t rows_n;

int dl_begin(const uint8_t *src, size_t len, int denom) {
  c.err = jpeg_std_error(&err);
  err.error_exit = fail;
  err.emit_message = quiet;
  warnings = 0;
  jpeg_create_decompress(&c);
  jpeg_mem_src(&c, src, (unsigned long)len);
  jpeg_read_header(&c, TRUE);
  out[0] = c.image_width; out[1] = c.image_height; out[2] = c.num_components;
  out[3] = c.jpeg_color_space; out[4] = c.progressive_mode; out[5] = 0; out[6] = 0;
  if (denom == 0) { jpeg_destroy_decompress(&c); return 1; }
  if (c.jpeg_color_space == JCS_CMYK || c.jpeg_color_space == JCS_YCCK) {
    jpeg_destroy_decompress(&c); dl_fail("a CMYK JPEG: save it as an RGB JPEG or PNG first"); return 0;
  }
  c.out_color_space = JCS_EXT_RGBA;
  c.scale_num = 1; c.scale_denom = (unsigned)denom;
  jpeg_start_decompress(&c);
  out[0] = c.output_width; out[1] = c.output_height;
  return 1;
}

int dl_rows(int n) {
  size_t stride = (size_t)c.output_width * 4;
  if (!rows || rows_n < (size_t)n) {
    free(rows); rows = malloc(stride * (size_t)n); rows_n = (size_t)n;
    if (!rows) { dl_fail("out of memory for the decoded rows"); return 0; }
  }
  int got = 0;
  while (got < n && c.output_scanline < c.output_height) {
    JSAMPROW row = rows + stride * (size_t)got;
    got += (int)jpeg_read_scanlines(&c, &row, 1);
  }
  out[5] = warnings; out[6] = (uint32_t)(uintptr_t)rows;
  return got;
}

void dl_end(void) {
  if (c.output_scanline == c.output_height) jpeg_finish_decompress(&c);
  jpeg_destroy_decompress(&c);
  free(rows); rows = 0; rows_n = 0;
}
