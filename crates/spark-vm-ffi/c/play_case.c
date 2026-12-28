#include <stdio.h>
#include <stdlib.h>

#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#endif

#include "spark_vm.h"

enum { STOP_BEAT = 0, STOP_ENDED = 3, PART_TEXT = 0 };

typedef struct Wire {
  const uint8_t *at;
  size_t left;
} Wire;

static void fail(const char *what) {
  fprintf(stderr, "play_case: %s\n", what);
  exit(1);
}

static const uint8_t *wire_take(Wire *wire, size_t size) {
  const uint8_t *taken = wire->at;
  if (size > wire->left) {
    fail("a result ends before what it says it holds");
  }
  wire->at += size;
  wire->left -= size;
  return taken;
}

static uint8_t wire_u8(Wire *wire) { return *wire_take(wire, 1); }

static uint32_t wire_u32(Wire *wire) {
  const uint8_t *bytes = wire_take(wire, 4);
  return (uint32_t)bytes[0] | (uint32_t)bytes[1] << 8 | (uint32_t)bytes[2] << 16 | (uint32_t)bytes[3] << 24;
}

static void write_bytes(const uint8_t *bytes, size_t size, FILE *to) {
  if (fwrite(bytes, 1, size, to) != size) {
    fail("the text cannot be written");
  }
}

static void print_beat_text(Wire *wire) {
  uint32_t parts = wire_u32(wire);
  for (uint32_t part = 0; part < parts; part += 1) {
    if (wire_u8(wire) != PART_TEXT) {
      fail("a beat holds a part that is no text");
    }
    uint32_t length = wire_u32(wire);
    write_bytes(wire_take(wire, length), length, stdout);
  }
}

static void host_log(void *user_data, uint32_t level, const uint8_t *text, size_t text_len) {
  (void)user_data;
  (void)level;
  write_bytes(text, text_len, stderr);
  fputc('\n', stderr);
}

static double host_unix_time(void *user_data) {
  (void)user_data;
  return 1779148800.0;
}

static double host_clock(void *user_data) {
  (void)user_data;
  return 0.0;
}

static int32_t host_local_offset(void *user_data, double unix_time) {
  (void)user_data;
  (void)unix_time;
  return 0;
}

static void host_progress(void *user_data, const int64_t *at) {
  (void)user_data;
  (void)at;
}

static uint8_t *read_file(const char *path, size_t *size) {
  FILE *file = fopen(path, "rb");
  if (file == NULL || fseek(file, 0, SEEK_END) != 0) {
    fail("the program cannot be opened");
  }
  long length = ftell(file);
  if (length < 0 || fseek(file, 0, SEEK_SET) != 0) {
    fail("the program cannot be measured");
  }
  uint8_t *bytes = malloc((size_t)length + 1);
  if (bytes == NULL || fread(bytes, 1, (size_t)length, file) != (size_t)length) {
    fail("the program cannot be read");
  }
  fclose(file);
  *size = (size_t)length;
  return bytes;
}

int main(int argc, char **argv) {
  if (argc != 2) {
    fail("usage: play_case <program.bin>");
  }
#ifdef _WIN32
  if (_setmode(_fileno(stdout), _O_BINARY) == -1) {
    fail("the output cannot be set to write each byte as it is");
  }
#endif
  size_t program_len = 0;
  uint8_t *program = read_file(argv[1], &program_len);
  SparkHost host = {NULL, host_log, host_unix_time, host_clock, host_local_offset, host_progress};
  uint8_t message[256];
  SparkErrorBuffer error = {message, sizeof message, 0};
  SparkVm *vm = NULL;
  SparkBytes declared = {NULL, 0};
  if (spark_vm_new(program, program_len, &host, &vm, &declared, &error) != SPARK_STATUS_OK) {
    int shown = (int)(error.len < sizeof message ? error.len : sizeof message);
    fprintf(stderr, "play_case: no VM was made of the program: %.*s\n", shown, (const char *)message);
    return 1;
  }
  free(program);
  Wire raised = {declared.data, declared.len};
  if (wire_u32(&raised) != 0) {
    fail("the declarations raised a diagnostic");
  }
  if (spark_vm_start(vm) != SPARK_STATUS_OK) {
    fail("the story did not start");
  }
  for (;;) {
    SparkBytes result = {NULL, 0};
    if (spark_vm_run(vm, &result) != SPARK_STATUS_OK) {
      fail("the story did not run");
    }
    Wire wire = {result.data, result.len};
    uint8_t stop = wire_u8(&wire);
    if (stop == STOP_ENDED) {
      break;
    }
    if (stop != STOP_BEAT) {
      fail("a run stopped for a reason this program does not know");
    }
    print_beat_text(&wire);
  }
  if (spark_vm_free(vm) != SPARK_STATUS_OK) {
    fail("the VM was not freed");
  }
  return 0;
}
