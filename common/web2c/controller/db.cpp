#include "control_utils.hpp"
#include <cstdio>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <map>
#include "kpathsea/filequery.hpp"
namespace fs = std::filesystem;

bool HashDB::hashDiffer::is_any_changed() const {
	return !added.empty() || !removed.empty();
}
bool HashDB::hashDiffer::is_tex_changed() const {
	return hasFileWithExt(added, ".tex") || hasFileWithExt(removed, ".tex");
}
bool HashDB::hashDiffer::is_bib_changed() const {
	return hasFileWithExt(added, ".bib") || hasFileWithExt(removed, ".bib");
}
bool HashDB::hashDiffer::is_idx_changed() const {
	return hasFileWithExt(added, ".idx") || hasFileWithExt(removed, ".idx");
}
bool HashDB::hashDiffer::is_this_changed(const vecstr& fileList) const {
	for (const auto& file : fileList) {
		if (added.find(file) != added.end() || removed.find(file) != removed.end()) {
			return true;
		}
	}
	return false;
}
std::ostream& operator<<(std::ostream& os, const HashDB::hashDiffer& data) {
	for (auto& [first, second] : data.added) {
		os << "> \"" << first << "\"=0x" << std::hex << second << std::oct << "\n";
	}
	for (auto& [first, second] : data.removed) {
		os << "< \"" << first << "\"=0x" << std::hex << second << std::oct << "\n";
	}
	return os;
}
bool HashDB::hashDiffer::hasFileWithExt(const hashList& list, const char* extension)
	const {
	const size_t extLen = strlen(extension);
	for (const auto& pair : list) {
		const std::string& filename = pair.first;
		if (filename.length() >= extLen &&
			filename.substr(filename.length() - extLen) == extension) {
			return true;
		}
	}
	return false;
}
void HashDB::buildDB() {
	db.clear();
	try {
		for (const auto& entry : fs::recursive_directory_iterator("/work")) {
			if (entry.is_regular_file()) {
				std::string absolutePath = fs::absolute(entry.path()).string();
				db[absolutePath]		 = simpleHash(absolutePath);
			}
		}
	}
	catch (...) {
	}
}

void HashDB::loadDB() {
	std::ifstream file("/tmp/hash.db", std::ios::binary);
	if (!file.is_open()) return;
	db.clear();
	uint32_t size;
	file.read(reinterpret_cast<char*>(&size), sizeof(size));
	for (uint32_t i = 0; i < size; ++i) {
		uint32_t pathLength;
		file.read(reinterpret_cast<char*>(&pathLength), sizeof(pathLength));

		std::string path(pathLength, '\0');
		file.read(&path[0], pathLength);

		uint32_t hashValue;
		file.read(reinterpret_cast<char*>(&hashValue), sizeof(hashValue));

		db[path] = hashValue;
	}
}

void HashDB::saveDB() {
	if (db.empty()) return;
	std::ofstream file("/tmp/hash.db", std::ios::binary);
	if (!file.is_open()) return;

	uint32_t size = db.size();
	file.write(reinterpret_cast<const char*>(&size), sizeof(size));

	for (const auto& pair : db) {
		uint32_t pathLength = pair.first.size();
		file.write(reinterpret_cast<const char*>(&pathLength), sizeof(pathLength));
		file.write(pair.first.c_str(), pathLength);
		file.write(reinterpret_cast<const char*>(&pair.second), sizeof(pair.second));
	}
}

extern std::set<cppstr> changed_files;
cppstr getFileNameFromPath(const cppstr& path);
HashDB::hashDiffer HashDB::operator-(const HashDB& rhs) {
	hashDiffer result;
	for (const auto& pair : db) {
		auto it = rhs.db.find(pair.first);
		if (it == rhs.db.end() || it->second != pair.second) {
			result.added[pair.first] = pair.second;
		}
		// A new file: lookups cached before it existed (a miss, or a TeX Live
		// file of the same name) must look again. This compared with the
		// other map's end() and never matched, so a file added after a
		// compile that missed it stayed missing until /tmp was emptied.
		if (it == rhs.db.end()) {
			changed_files.insert(getFileNameFromPath(pair.first));
		}
	}
	for (const auto& pair : rhs.db) {
		auto it = db.find(pair.first);
		if (it == db.end() || it->second != pair.second) {
			result.removed[pair.first] = pair.second;
		}
		if (it == db.end()) {
			changed_files.insert(getFileNameFromPath(pair.first));
		}
	}
	return result;
}

std::ostream& operator<<(std::ostream& os, const HashDB& data) {
	for (const auto& pair : data.db) {
		os << "\"" << pair.first << "\"=0x" << std::hex << pair.second << std::oct
		   << "\n";
	}
	return os;
}

// Every compile hashes every project file, images included. Reading a byte
// at a time through an ifstream cost ~40 ns per byte; this reads blocks and
// gives the same values, so a hash.db written before still compares equal.
uint32_t simpleHash(const std::string& filePath) {
	FILE* file = fopen(filePath.c_str(), "rb");
	if (file == nullptr) return 0;
	uint32_t	   hash = 0;
	const uint32_t seed = 131;
	static unsigned char buf[1 << 16];
	size_t				 n;
	while ((n = fread(buf, 1, sizeof(buf), file)) > 0) {
		for (size_t i = 0; i < n; ++i) hash = hash * seed + buf[i];
	}
	fclose(file);
	return hash;
}
