#ifndef SPARK_VM_H
#define SPARK_VM_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef enum SparkStatus {
  SPARK_STATUS_OK = 0,
  SPARK_STATUS_NULL_POINTER = 1,
  SPARK_STATUS_MALFORMED = 2,
  SPARK_STATUS_UNKNOWN_FUNCTION = 3,
  SPARK_STATUS_BUSY = 4,
  SPARK_STATUS_PANIC = 5
} SparkStatus;

#define SPARK_LOG_INFO 0u
#define SPARK_CONSOLE_CLOSED 0u
#define SPARK_CONSOLE_OPEN 1u

typedef struct SparkVm SparkVm;

typedef struct SparkBytes {
  const uint8_t *data;
  size_t len;
} SparkBytes;

typedef struct SparkErrorBuffer {
  uint8_t *data;
  size_t capacity;
  size_t len;
} SparkErrorBuffer;

typedef struct SparkHost {
  void *user_data;
  void (*log)(void *user_data, uint32_t level, SparkBytes text, const int64_t *at, SparkBytes warned_before);
  double (*unix_time)(void *user_data);
  double (*clock)(void *user_data);
  int32_t (*local_offset)(void *user_data, double unix_time);
  void (*toggle_console)(void *user_data, uint32_t console);
  void (*progress)(void *user_data, const int64_t *at);
} SparkHost;

SparkStatus spark_vm_new(const uint8_t *program, size_t program_len, const SparkHost *host, SparkVm **out_vm, SparkBytes *out_declared, SparkErrorBuffer *error);

SparkStatus spark_vm_start(SparkVm *vm);

SparkStatus spark_vm_run(SparkVm *vm, SparkBytes *out_result);

SparkStatus spark_vm_free(SparkVm *vm);

#ifdef __cplusplus
}
#endif

#endif
