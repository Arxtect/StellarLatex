#pragma once
#include <string>
namespace extractor {
/**
 * @brief extract .tar.xz file
 * 
 * @param archive_path .tar.xz file path
 * @param target_file file path in archive_path
 * @param output_path where to write
 * @return true extract success
 * @return false extract failed
 */
bool tar_xz(const char* archive_path, const char* target_file, const char* output_path);
/**
 * @brief extract .tar.xz file
 * 
 * @param archive_path .tar.xz file path
 * @param target_file file path in archive_path
 * @param output_path where to write
 * @return true extract success
 * @return false extract failed
 */
bool tar_xz(std::string archive_path, std::string target_file, std::string output_path);
/**
 * @brief extract full .tar.xz file
 * 
 * @param archive_path .tar.xz file path
 * @param output_path where to write
 * @return true extract success
 * @return false extract failed
 */
bool tar_xz(std::string archive_path, std::string output_path);
/**
 * @brief extract full .tar.xz file
 * 
 * @param archive_path .tar.xz file path
 * @param output_path where to write
 * @return true extract success
 * @return false extract failed
 */
bool tar_xz(const char* archive_path, const char* output_path);
/**
 * @brief extract .xz file
 * 
 * @param archive_path .xz file path
 * @param output_path where to write
 * @return true extract success
 * @return false extract failed
 */
bool xz(const char* archive_path, const char* output_path);
/**
 * @brief extract .xz file
 * 
 * @param archive_path .xz file path
 * @param output_path where to write
 * @return true extract success
 * @return false extract failed
 */
bool xz(std::string archive_path, std::string output_path);
/**
 * @brief decompress a whole .xz file, e.g. a .tar.xz into a .tar
 *
 * Unlike xz(), a read error is a failure: the partial output is removed.
 *
 * @param archive_path .xz file path
 * @param output_path where to write
 * @return true when the whole stream was decompressed
 */
bool unxz_file(const std::string& archive_path, const std::string& output_path);
/**
 * @brief extract one file from an uncompressed .tar
 *
 * Same lookup as tar_xz(archive, target, output), but skipping the entries
 * before the target only seeks over them instead of decompressing them.
 *
 * @param tar_path .tar file path
 * @param target_file file path in tar_path
 * @param output_path where to write
 * @return true extract success
 * @return false not found, or extract failed
 */
bool tar(const std::string& tar_path, const std::string& target_file,
		 const std::string& output_path);
}  // namespace extractor
